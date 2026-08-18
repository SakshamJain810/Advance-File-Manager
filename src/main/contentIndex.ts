import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { app } from 'electron';
import type { FileEntry, OperationResult } from '../shared/types';
import { ok, fail } from './fileOps';
import { walkTree, SKIP_DIR_NAMES } from './traversal';
import { extractText, isExtractable, tokenize } from './contentExtract';

// ---------------------------------------------------------------------------
// Phase 8 — persistent local content index.
//
// Stores extracted text (capped per file and in total) on disk, versioned and
// rebuilt incrementally: a file is re-extracted only when its mtime/size
// changed; entries whose files disappeared are dropped. Protected system
// directories (Windows, Program Files, …) are excluded by default. Content
// never leaves the machine — searching is a local term lookup that returns
// matched terms + a snippet so results explain WHY they matched.
// ---------------------------------------------------------------------------

export const INDEX_VERSION = 1;
const MAX_FILE_TEXT_BYTES = 512 * 1024; // stored text cap per file
const MAX_FILES = 20_000; // index entry cap (safe cleanup)
const MAX_TEXT_FILE_SIZE = 4 * 1024 * 1024; // never even read larger files

export interface ContentIndexEntry {
  path: string;
  name: string;
  size: number;
  modified: number;
  text: string;
  method: 'text' | 'office_xml' | 'pdf';
}

export interface ContentIndexState {
  version: number;
  entries: ContentIndexEntry[];
  /** Root directories this index was built over. */
  roots: string[];
  updatedAt: number;
}

export interface ContentMatch extends FileEntry {
  /** Why the file matched: the query terms found in its content. */
  matchedTerms: string[];
  /** A short excerpt around the first match. */
  snippet: string;
}

export interface ContentSearchResult {
  query: string;
  matches: ContentMatch[];
  totalFound: number;
  indexSize: number;
  truncated: boolean;
}

export interface IndexStats {
  files: number;
  bytes: number;
  roots: string[];
  version: number;
  updatedAt: number;
  extractable: number;
}

// Directories that must never be content-indexed (system locations).
const PROTECTED_DIR_NAMES = new Set<string>([
  ...SKIP_DIR_NAMES,
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'system volume information',
  '$recycle.bin',
  'perflogs',
  'recovery'
]);

function indexPath(): string {
  return path.join(app.getPath('userData'), 'content-index.json');
}

async function readIndex(): Promise<ContentIndexState> {
  try {
    const raw = await fsp.readFile(indexPath(), 'utf8');
    const data = JSON.parse(raw) as ContentIndexState;
    if (!data || data.version !== INDEX_VERSION || !Array.isArray(data.entries)) {
      return { version: INDEX_VERSION, entries: [], roots: [], updatedAt: 0 };
    }
    return data;
  } catch {
    return { version: INDEX_VERSION, entries: [], roots: [], updatedAt: 0 };
  }
}

async function writeIndex(state: ContentIndexState): Promise<void> {
  await fsp.mkdir(path.dirname(indexPath()), { recursive: true });
  await fsp.writeFile(indexPath(), JSON.stringify(state), 'utf8');
}

function withinProtectedDir(filePath: string): boolean {
  const parts = filePath.split(/[\\/]+/);
  // Skip the drive root segment (eg "C:").
  for (let i = 1; i < parts.length - 1; i += 1) {
    if (PROTECTED_DIR_NAMES.has(parts[i].toLowerCase())) return true;
  }
  return false;
}

/**
 * Incrementally refresh the index for a root directory. Files are re-extracted
 * only when mtime/size changed since the last build; missing files are dropped;
 * entries above the caps are trimmed (oldest modified first) so the index never
 * grows without bound. Returns the number of files indexed.
 */
export async function rebuildIndex(rootDir: string): Promise<OperationResult<IndexStats>> {
  try {
    const state = await readIndex();
    const byPath = new Map<string, ContentIndexEntry>();
    for (const e of state.entries) byPath.set(e.path, e);

    const extractable: string[] = [];
    await walkTree({
      rootDir,
      visitor: {
        onFile(entry) {
          if (entry.size > MAX_TEXT_FILE_SIZE) return;
          if (!isExtractable(entry.name)) return;
          if (withinProtectedDir(entry.path)) return;
          extractable.push(entry.path);
        }
      }
    });

    for (const filePath of extractable) {
      // Skip anything outside the requested root (stale entries from other roots).
      const rel = path.relative(rootDir, filePath);
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue;
      const existing = byPath.get(filePath);
      let st;
      try {
        st = await fsp.stat(filePath);
      } catch {
        byPath.delete(filePath);
        continue;
      }
      if (existing && existing.modified === st.mtimeMs && existing.size === st.size) {
        continue;
      }
      let buf: Buffer;
      try {
        buf = await fsp.readFile(filePath);
      } catch {
        continue;
      }
      const extracted = extractText(path.basename(filePath), buf);
      if (!extracted.ok || !extracted.text) {
        // Keep the entry out (or drop stale content for this path).
        byPath.delete(filePath);
        continue;
      }
      const capped = extracted.text.length > MAX_FILE_TEXT_BYTES ? extracted.text.slice(0, MAX_FILE_TEXT_BYTES) : extracted.text;
      byPath.set(filePath, {
        path: filePath,
        name: path.basename(filePath),
        size: st.size,
        modified: st.mtimeMs,
        text: capped,
        method: extracted.method ?? 'text'
      });
    }

    // Drop entries whose files no longer exist anywhere (or are outside roots).
    const roots = new Set<string>(state.roots);
    roots.add(rootDir);
    for (const [p, e] of byPath) {
      const insideAnyRoot = [...roots].some((r) => p === r || p.startsWith(r.replace(/[\\/]+$/, '') + '\\') || p.startsWith(r.replace(/[\\/]+$/, '') + '/'));
      if (!insideAnyRoot) {
        byPath.delete(p);
        continue;
      }
      try {
        const st = await fsp.stat(p);
        if (st.mtimeMs !== e.modified || st.size !== e.size) byPath.delete(p);
      } catch {
        byPath.delete(p);
      }
    }

    let entries = [...byPath.values()];
    // Safe cleanup: keep the most-recently-modified files when over the cap.
    if (entries.length > MAX_FILES) {
      entries.sort((a, b) => b.modified - a.modified);
      entries = entries.slice(0, MAX_FILES);
    }
    const next: ContentIndexState = {
      version: INDEX_VERSION,
      entries,
      roots: [...roots],
      updatedAt: Date.now()
    };
    await writeIndex(next);

    const bytes = entries.reduce((a, e) => a + e.text.length, 0);
    return ok({
      files: entries.length,
      bytes,
      roots: [...roots],
      version: INDEX_VERSION,
      updatedAt: next.updatedAt,
      extractable: extractable.length
    });
  } catch (err) {
    return fail(err);
  }
}

/** Drop the entire index (safe cleanup / config change). */
export async function clearIndex(): Promise<OperationResult> {
  try {
    await writeIndex({ version: INDEX_VERSION, entries: [], roots: [], updatedAt: Date.now() });
    return ok();
  } catch (err) {
    return fail(err);
  }
}

/** Current index stats without rebuilding. */
export async function indexStats(): Promise<OperationResult<IndexStats>> {
  const state = await readIndex();
  return ok({
    files: state.entries.length,
    bytes: state.entries.reduce((a, e) => a + e.text.length, 0),
    roots: state.roots,
    version: state.version,
    updatedAt: state.updatedAt,
    extractable: state.entries.length
  });
}

function snippetAround(text: string, term: string, radius = 90): string {
  const idx = text.toLowerCase().indexOf(term.toLowerCase());
  if (idx < 0) return text.slice(0, radius * 2);
  const start = Math.max(0, idx - radius);
  const end = Math.min(text.length, idx + term.length + radius);
  let s = text.slice(start, end).replace(/\s+/g, ' ');
  if (start > 0) s = `…${s}`;
  if (end < text.length) s = `${s}…`;
  return s;
}

/**
 * Search the index for files whose content contains ALL query terms (simple
 * AND semantics over the extracted text). When `rootDir` is given, only files
 * inside that scope are returned (the user asked to search there). Each match
 * explains why it matched (terms + snippet). Content never leaves this machine.
 */
export async function searchContent(
  query: string,
  limit = 100,
  rootDir?: string
): Promise<OperationResult<ContentSearchResult>> {
  const state = await readIndex();
  const terms = tokenize(query);
  if (terms.length === 0) {
    return { ok: false, error: 'No searchable terms in the query.' };
  }
  const base = rootDir ? rootDir.replace(/[\\/]+$/, '') : null;
  const matches: ContentMatch[] = [];
  let totalFound = 0;
  let truncated = false;
  for (const e of state.entries) {
    if (base) {
      const p = e.path.replace(/[\\/]+$/, '');
      const isInside = p === base || p.startsWith(base + '\\') || p.startsWith(base + '/');
      if (!isInside) continue;
    }
    const lower = e.text.toLowerCase();
    const present = terms.filter((t) => lower.includes(t));
    if (present.length === terms.length) {
      totalFound += 1;
      if (matches.length < limit) {
        matches.push({
          name: e.name,
          path: e.path,
          kind: 'file',
          size: e.size,
          modified: e.modified,
          matchedTerms: present,
          snippet: snippetAround(e.text, present[0])
        });
      } else {
        truncated = true;
      }
    }
  }
  return ok({ query, matches, totalFound, indexSize: state.entries.length, truncated });
}
