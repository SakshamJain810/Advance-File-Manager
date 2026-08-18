import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { FileEntry, OperationResult, SearchOptions, SearchResult } from '../shared/types';
import { ok, fail } from './fileOps';
import { isLegacyJunctionAlias, SKIP_DIR_NAMES } from './traversal';

// ---------------------------------------------------------------------------
// Deep, controlled filesystem search.
//
// Design: a directory WORK QUEUE drained by a bounded worker pool (not a
// recursive DFS). Each worker dequeues a directory, resolves it to its real
// (junction/symlink-free) path, enumerates it, checks every entry against the
// filters, and enqueues child directories. The queue drains until the whole
// scope is exhausted, a documented resource safety limit is hit, or the user
// cancels. Concurrency bounds the number of simultaneous readdir/stat calls
// so the filesystem is never overwhelmed, and an enormous directory never
// starves sibling branches — they are all in the same queue.
//
// Complete vs partial is reported HONESTLY: `complete` is true only when the
// queue drained, nothing was cancelled or truncated, and no location was
// inaccessible. The caller/UI must never claim a full scan when the search
// actually stopped early.
// ---------------------------------------------------------------------------

const DEFAULT_LIMIT = 200;
/** Default nesting cap for scoped searches (documented safety limit). */
const DEFAULT_MAX_DEPTH = 32;
/** Exact-filename / multi-root ("This PC") searches reach files at ANY depth. */
const DEEP_MAX_DEPTH = 64;
/** Default resource safety limit: entries examined per search. */
const DEFAULT_ENTRY_BUDGET = 1_000_000;
/** Exact-filename / multi-root searches get a larger (still finite) cap. */
const DEEP_ENTRY_BUDGET = 5_000_000;
const DEFAULT_CONCURRENCY = 16;
const MAX_CONCURRENCY = 32;
/**
 * Matches beyond this are counted but not retained for ranking, so a search
 * that finds hundreds of thousands of files still reports the real total
 * without holding them all in memory. `hasMore` reports the gap honestly.
 */
const MAX_STORED_MATCHES = 50_000;

/** Cooperative progress snapshot for long-running searches. */
export interface SearchProgress {
  /** Filesystem entries examined so far (files + dirs). */
  scannedItems: number;
  /** Directories enumerated so far. */
  scannedDirs: number;
  /** Matching entries found so far (real count). */
  matchesFound: number;
  /** Directory currently being processed. */
  currentPath?: string;
  /** 0-based index of the root currently being traversed. */
  rootIndex: number;
  /** Total number of roots in this search. */
  rootCount: number;
}

export interface SearchHooks {
  /** Cooperative cancellation: set `signal.aborted = true` from any thread. */
  signal?: { aborted: boolean };
  /** Progress callback (internally throttled). */
  onProgress?: (p: SearchProgress) => void;
  /** Filesystem seam for deterministic tests (defaults to node:fs promises). */
  fs?: SearchFs;
}

/** Minimal filesystem surface the traversal needs (testable seam). */
export interface SearchFs {
  realpath(p: string): Promise<string>;
  readdir(p: string): Promise<string[]>;
  stat(p: string): Promise<{ size: number; mtimeMs: number; isDirectory(): boolean }>;
}

export const realSearchFs: SearchFs = {
  realpath: (p) => fsp.realpath(p),
  readdir: (p) => fsp.readdir(p),
  stat: (p) => fsp.stat(p)
};

function toEntry(full: string, st: { size: number; mtimeMs: number; isDirectory(): boolean }): FileEntry {
  return {
    name: path.basename(full),
    path: full,
    kind: st.isDirectory() ? 'directory' : 'file',
    size: st.size,
    modified: st.mtimeMs
  };
}

export async function search(options: SearchOptions, hooks?: SearchHooks): Promise<OperationResult<SearchResult>> {
  const fs = hooks?.fs ?? realSearchFs;
  const signal = hooks?.signal;
  const onProgress = hooks?.onProgress;

  let query = (options.query ?? '').trim().toLowerCase();
  // Conventional Explorer syntax: "*.pdf" filters by extension AND name
  // wildcard. When the query is exactly "*.ext", treat it as an extension
  // filter so it does not also require the filename to contain "*.pdf".
  let extFilter = (options.ext ?? '').trim().toLowerCase().replace(/^\./, '');
  const wildcardExt = query.match(/^\*\.([a-z0-9]{1,8})$/);
  if (wildcardExt) {
    extFilter = wildcardExt[1];
    query = '';
  }
  const minSize = options.minSize;
  const maxSize = options.maxSize;
  const minModified = options.minModified;
  const maxModified = options.maxModified;
  const includeFiles = options.includeFiles !== false;
  const includeDirs = options.includeDirs === true;
  const limit = Math.max(1, options.limit ?? DEFAULT_LIMIT);

  const home = os.homedir();
  const multiRoot = Array.isArray(options.roots) && options.roots.length > 0;
  const roots = (multiRoot ? [...options.roots!] : [options.rootDir || ''])
    .map((r) => r.trim())
    .filter((r) => r.length > 0);
  // Documented contract: empty rootDir = home directory.
  if (roots.length === 0) roots.push(home);

  const q = query.trim();
  // A name query that targets a concrete filename (has an extension or a
  // path-style separator, eg "pass_mgmr.txt") must reach it at ANY depth.
  const isExactNameQuery = q.length > 0 && (q.includes('.') || q.includes('\\') || q.includes('/'));
  const deep = isExactNameQuery || multiRoot;
  const maxDepth = options.maxDepth ?? (deep ? DEEP_MAX_DEPTH : DEFAULT_MAX_DEPTH);
  const entryBudget = options.visitBudget ?? (deep ? DEEP_ENTRY_BUDGET : DEFAULT_ENTRY_BUDGET);
  const concurrency = Math.min(Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY), MAX_CONCURRENCY);

  // -------------------------------------------------------------------------
  // Traversal state
  // -------------------------------------------------------------------------
  const matches: FileEntry[] = [];
  let storedMatches = 0;
  let totalFound = 0;
  let scannedItems = 0;
  let scannedDirs = 0;
  let inaccessibleCount = 0;
  let truncated = false;
  let cancelled = false;
  // Live view of the shared cancellation flag — checked at every opportunity
  // so Cancel stops the walk promptly.
  const isCancelled = (): boolean => (signal?.aborted === true);
  const qLower = q.toLowerCase();
  // Directories already enumerated, keyed by their REAL (junction-resolved)
  // path — shared across ALL roots so overlapping roots and junction aliases
  // are never descended (or double-counted) twice. Windows paths are compared
  // case-insensitively (NTFS is case-insensitive; realpath casing can differ).
  const walkedDirs = new Set<string>();
  const seenMatches = new Set<string>();
  const visitedKey = (p: string): string => (process.platform === 'win32' ? p.toLowerCase() : p);

  const matchesName = (name: string): boolean => (query.length === 0 ? true : name.toLowerCase().includes(query));
  const matchesExt = (name: string, isDir: boolean): boolean => {
    if (extFilter.length === 0) return true;
    if (isDir) return false;
    const dot = name.lastIndexOf('.');
    return dot > 0 && name.slice(dot + 1).toLowerCase() === extFilter;
  };
  const matchesSize = (size: number): boolean => {
    if (minSize !== undefined && size < minSize) return false;
    if (maxSize !== undefined && size > maxSize) return false;
    return true;
  };
  const matchesModified = (mtimeMs: number): boolean => {
    if (minModified !== undefined && mtimeMs < minModified) return false;
    if (maxModified !== undefined && mtimeMs > maxModified) return false;
    return true;
  };
  const wantsOutsideLimit = (isDir: boolean): boolean => (isDir ? includeDirs : includeFiles);

  const recordMatch = (entry: FileEntry): void => {
    totalFound += 1;
    const key = visitedKey(entry.path);
    if (seenMatches.has(key)) return; // duplicate path guard (defensive)
    seenMatches.add(key);
    if (storedMatches < MAX_STORED_MATCHES) {
      matches.push(entry);
      storedMatches += 1;
    }
  };

  // -------------------------------------------------------------------------
  // Progress (throttled so a fast search does not spam the caller)
  // -------------------------------------------------------------------------
  let lastProgressAt = 0;
  const maybeProgress = (dir: string, rootIndex: number, force = false): void => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastProgressAt < 250) return;
    lastProgressAt = now;
    onProgress({
      scannedItems,
      scannedDirs,
      matchesFound: totalFound,
      currentPath: dir,
      rootIndex,
      rootCount: roots.length
    });
  };

  // -------------------------------------------------------------------------
  // Directory processing + bounded worker pool (per root, shared state)
  // -------------------------------------------------------------------------
  async function walkRoot(root: string, rootIndex: number): Promise<void> {
    // A root that is itself a legacy junction alias (or resolves elsewhere) is
    // walked through its canonical path — an explicit root is never silently
    // skipped, and the shared visited set prevents double descent.
    let canonicalRoot: string;
    try {
      canonicalRoot = await fs.realpath(root);
    } catch {
      canonicalRoot = root;
    }

    let pending = 0;
    let active = 0;
    let settled = false;
    let resolveDone!: () => void;
    const done = new Promise<void>((r) => {
      resolveDone = r;
    });
    const queue: { dir: string; depth: number }[] = [];

    const maybeDone = (): void => {
      if (!settled && pending === 0 && active === 0) {
        settled = true;
        resolveDone();
      }
    };
    const pump = (): void => {
      if (truncated || isCancelled()) {
        // Stop early: drop the queued backlog so pending can drain. Items
        // already dequeued finish their current directory and stop at the
        // next truncation/cancellation check. pending is always
        // queue.length + active, so subtracting the dropped count keeps the
        // drain counter correct and `done` always resolves.
        if (queue.length > 0) {
          pending -= queue.length;
          queue.length = 0;
        }
      } else {
        while (active < concurrency && queue.length > 0) {
          const item = queue.shift()!;
          active += 1;
          void (async () => {
            try {
              await processDir(item.dir, item.depth, rootIndex);
            } catch {
              // processDir is defensive; an unexpected error must never abort
              // the whole search — other branches keep going.
            } finally {
              active -= 1;
              pending -= 1;
              pump();
              maybeDone();
            }
          })();
        }
      }
      maybeDone();
    };
    const enqueue = (dir: string, depth: number): void => {
      if (truncated || isCancelled()) return;
      pending += 1;
      queue.push({ dir, depth });
      pump();
    };

    async function processDir(dir: string, depth: number, rootIndex: number): Promise<void> {
      if (truncated || isCancelled()) return;
      if (depth > maxDepth) return;

      // Resolve once per directory: junction loops resolve back to an ancestor
      // whose realpath is already in the set, so descent stops.
      let realDir: string;
      try {
        realDir = await fs.realpath(dir);
      } catch {
        realDir = dir; // path disappeared or is inaccessible — use literal path
      }
      // Legacy junction aliases (eg C:\Documents and Settings → C:\Users)
      // resolve to canonical locations walked through their real path.
      // Following the alias first poisons the visited set so the canonical dir
      // is never enumerated — the "C:\Users walked but not descended" bug.
      if (isLegacyJunctionAlias(dir, realDir)) return;
      if (walkedDirs.has(visitedKey(realDir))) return;

      let names: string[];
      try {
        names = await fs.readdir(dir);
      } catch {
        // Unreadable directory (permissions, disconnected drive) — skipped but
        // COUNTED, so the result honestly reports "some locations could not be
        // scanned" instead of claiming a complete search.
        inaccessibleCount += 1;
        return;
      }
      // Mark walked only after a successful readdir: an unreadable dir must
      // not poison the set for its canonical path.
      walkedDirs.add(visitedKey(realDir));
      scannedDirs += 1;

      for (const name of names) {
        if (truncated || isCancelled()) return;
        // Skip symlink-ish / junction-heavy system dirs by name heuristics.
        if (SKIP_DIR_NAMES.has(name.toLowerCase())) continue;
        const full = path.join(dir, name);
        let st: { size: number; mtimeMs: number; isDirectory(): boolean };
        try {
          // stat only — file CONTENT is never opened, so OneDrive
          // Files-On-Demand placeholders are never hydrated by a search.
          st = await fs.stat(full);
        } catch {
          continue; // vanished or inaccessible entry — skip silently
        }
        scannedItems += 1;
        if (scannedItems > entryBudget) {
          truncated = true;
          return;
        }
        const isDir = st.isDirectory();
        if (
          wantsOutsideLimit(isDir) &&
          matchesName(name) &&
          matchesExt(name, isDir) &&
          matchesSize(st.size) &&
          matchesModified(st.mtimeMs)
        ) {
          recordMatch(toEntry(full, st));
        }
        if (isDir) enqueue(full, depth + 1);
      }
      maybeProgress(dir, rootIndex);
    }

    enqueue(canonicalRoot, 0);
    await done;
  }

  let lastRootIndex = 0;
  try {
    for (let i = 0; i < roots.length; i += 1) {
      if (truncated || isCancelled()) break;
      lastRootIndex = i;
      await walkRoot(roots[i], i);
    }
    // Freeze the final cancellation state into the result before it is built.
    cancelled = isCancelled();
    maybeProgress(roots[lastRootIndex] ?? '', lastRootIndex, true);

    // Filename-priority ranking: exact (case-insensitive) > prefix > substring,
    // so a concrete requested file outranks unrelated earlier results. The
    // limit trims the ranked list but never hides that more matches exist.
    if (qLower.length > 0) {
      const nameScore = (e: FileEntry): number => {
        const n = e.name.toLowerCase();
        if (n === qLower) return 0;
        if (n.startsWith(qLower)) return 1;
        const base = qLower.replace(/\.[a-z0-9]+$/, '');
        if (base.length >= 3 && n.startsWith(base)) return 2;
        return 3;
      };
      matches.sort((a, b) => nameScore(a) - nameScore(b));
    }
    const capped = matches.slice(0, limit);
    const hasMore = totalFound > capped.length;

    return ok({
      query: options.query,
      rootDir: roots[0],
      roots,
      matches: capped,
      totalFound,
      hasMore,
      truncated,
      complete: !cancelled && !truncated && inaccessibleCount === 0,
      cancelled,
      inaccessibleCount,
      scannedItems,
      scannedDirs
    });
  } catch (err) {
    return fail(err);
  }
}
