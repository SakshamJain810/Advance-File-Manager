import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { FileEntry, OperationResult, SearchOptions, SearchResult } from '../shared/types';
import { ok, fail } from './fileOps';

const DEFAULT_LIMIT = 200;
const DEFAULT_MAX_DEPTH = 6;
const VISIT_BUDGET = 20000; // max directory entries to examine per search

function toEntry(full: string, st: { size: number; mtimeMs: number; isDirectory(): boolean }): FileEntry {
  return {
    name: path.basename(full),
    path: full,
    kind: st.isDirectory() ? 'directory' : 'file',
    size: st.size,
    modified: st.mtimeMs
  };
}

export async function search(options: SearchOptions): Promise<OperationResult<SearchResult>> {
  const rootDir = options.rootDir;
  const query = (options.query ?? '').trim().toLowerCase();
  const extFilter = (options.ext ?? '').trim().toLowerCase().replace(/^\./, '');
  const includeFiles = options.includeFiles !== false;
  const includeDirs = options.includeDirs === true;
  const limit = options.limit ?? DEFAULT_LIMIT;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;

  const matches: FileEntry[] = [];
  let totalFound = 0;
  let visited = 0;
  let truncated = false;

  // Directories already walked, keyed by their real (symlink/junction-resolved)
  // path. Windows junctions are reparse points that `stat` reports as
  // directories; without this set a junction back to an ancestor would be
  // followed forever.
  const walkedDirs = new Set<string>();

  const matchesName = (name: string): boolean => {
    if (query.length === 0) return true;
    return name.toLowerCase().includes(query);
  };
  const matchesExt = (name: string, isDir: boolean): boolean => {
    if (extFilter.length === 0) return true;
    if (isDir) return false;
    const dot = name.lastIndexOf('.');
    return dot > 0 && name.slice(dot + 1).toLowerCase() === extFilter;
  };

  const wantsOutsideLimit = (isDir: boolean): boolean =>
    (isDir && includeDirs) || (!isDir && includeFiles);

  async function walk(dir: string, depth: number): Promise<void> {
    if (truncated || depth > maxDepth) return;
    // Resolve once per directory: junction loops resolve back to an ancestor
    // whose realpath is already in the set, so we stop descending.
    let realDir: string;
    try {
      realDir = await fsp.realpath(dir);
    } catch {
      realDir = dir; // path disappeared or is inaccessible — use literal path
    }
    if (walkedDirs.has(realDir)) return;
    walkedDirs.add(realDir);
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return; // unreadable dir (permissions, disconnected drive) — skip silently
    }
    for (const name of names) {
      if (truncated) return;
      // Skip symlink-ish / junction-heavy system dirs by name heuristics.
      if (name === 'node_modules' || name === '.git' || name === '$Recycle.Bin' || name === 'System Volume Information') {
        continue;
      }
      const full = path.join(dir, name);
      let st;
      try {
        st = await fsp.stat(full);
      } catch {
        continue; // vanished or inaccessible
      }
      visited += 1;
      if (visited > VISIT_BUDGET) {
        truncated = true;
        return;
      }
      const isDir = st.isDirectory();
      if (wantsOutsideLimit(isDir) && matchesName(name) && matchesExt(name, isDir)) {
        totalFound += 1;
        if (matches.length < limit) {
          matches.push(toEntry(full, st));
        } else {
          truncated = true;
          return;
        }
      }
      if (isDir) await walk(full, depth + 1);
    }
  }

  try {
    await walk(rootDir, 0);
    return ok({
      query: options.query,
      rootDir,
      matches,
      totalFound,
      truncated
    });
  } catch (err) {
    return fail(err);
  }
}
