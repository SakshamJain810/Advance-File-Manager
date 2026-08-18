import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type {
  AnalyticsResult,
  CleanupCandidate,
  CleanupResult,
  FileEntry,
  OperationResult
} from '../shared/types';
import { ok, fail } from './fileOps';
import { isLegacyJunctionAlias } from './traversal';

const VISIT_BUDGET = 50000; // cap entries visited per analysis
const LARGEST_KEEP = 20;
const RECENT_KEEP = 20;

export async function analyzeDirectory(rootDir: string): Promise<OperationResult<AnalyticsResult>> {
  let totalFiles = 0;
  let totalDirs = 0;
  let totalSize = 0;
  let visited = 0;
  let truncated = false;
  // Realpath-keyed set of directories already descended. Prevents infinite
  // traversal through Windows junctions / symlink cycles.
  const walkedDirs = new Set<string>();
  const byExt = new Map<string, { count: number; size: number }>();
  const largest: FileEntry[] = [];
  const recent: FileEntry[] = [];

  function pushTopN(list: FileEntry[], entry: FileEntry, key: (e: FileEntry) => number, keep: number): void {
    list.push(entry);
    list.sort((a, b) => key(b) - key(a));
    if (list.length > keep) list.length = keep;
  }

  async function walk(dir: string): Promise<void> {
    if (truncated) return;
    let realDir: string;
    try {
      realDir = await fsp.realpath(dir);
    } catch {
      realDir = dir;
    }
    // Legacy junction alias (eg C:\Documents and Settings → C:\Users): its
    // canonical location is walked through the real path; following the alias
    // first poisons the visited set so the canonical dir is never descended.
    if (isLegacyJunctionAlias(dir, realDir)) return;
    if (walkedDirs.has(realDir)) return;
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
    // Mark walked only after a successful readdir so an unreadable dir never
    // poisons the set for its canonical path.
    walkedDirs.add(realDir);
    for (const name of names) {
      if (truncated) return;
      if (name === 'node_modules' || name === '.git' || name === '$Recycle.Bin' || name === 'System Volume Information') {
        continue;
      }
      const full = path.join(dir, name);
      let st;
      try {
        st = await fsp.stat(full);
      } catch {
        continue;
      }
      visited += 1;
      if (visited > VISIT_BUDGET) {
        truncated = true;
        return;
      }
      if (st.isDirectory()) {
        totalDirs += 1;
        await walk(full);
      } else {
        totalFiles += 1;
        totalSize += st.size;
        const dot = name.lastIndexOf('.');
        const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '(no ext)';
        const cur = byExt.get(ext) ?? { count: 0, size: 0 };
        cur.count += 1;
        cur.size += st.size;
        byExt.set(ext, cur);
        const entry: FileEntry = {
          name,
          path: full,
          kind: 'file',
          size: st.size,
          modified: st.mtimeMs
        };
        pushTopN(largest, entry, (e) => e.size, LARGEST_KEEP);
        pushTopN(recent, entry, (e) => e.modified, RECENT_KEEP);
      }
    }
  }

  try {
    const rootStat = await fsp.stat(rootDir);
    if (!rootStat.isDirectory()) return { ok: false, error: 'Not a directory.' };
    await walk(rootDir);
    const byExtension = [...byExt.entries()]
      .map(([ext, v]) => ({ ext, count: v.count, size: v.size }))
      .sort((a, b) => b.size - a.size)
      .slice(0, 15);
    return ok({
      rootDir,
      totalFiles,
      totalDirs,
      totalSize,
      byExtension,
      largestFiles: largest,
      recentFiles: recent,
      truncated
    });
  } catch (err) {
    return fail(err);
  }
}

const TEMP_EXTS = new Set(['tmp', 'temp', 'bak', 'old', 'swp', 'log', 'dmp', 'chk']);
const TEMP_NAMES = /^(~|thumbs\.db$|\.ds_store$|desktop\.ini$)/i;
const LARGE_FILE_BYTES = 100 * 1024 * 1024; // 100 MB
const OLD_FILE_MS = 180 * 24 * 60 * 60 * 1000; // 180 days

export async function findCleanupCandidates(rootDir: string): Promise<OperationResult<CleanupResult>> {
  const candidates: CleanupCandidate[] = [];
  let visited = 0;
  let truncated = false;
  const now = Date.now();
  // Realpath-keyed set of directories already descended (junction/symlink cycle guard).
  const walkedDirs = new Set<string>();

  async function walk(dir: string): Promise<void> {
    if (truncated) return;
    let realDir: string;
    try {
      realDir = await fsp.realpath(dir);
    } catch {
      realDir = dir;
    }
    // Legacy junction alias (eg C:\Documents and Settings → C:\Users): its
    // canonical location is walked through the real path; following the alias
    // first poisons the visited set so the canonical dir is never descended.
    if (isLegacyJunctionAlias(dir, realDir)) return;
    if (walkedDirs.has(realDir)) return;
    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
    // Mark walked only after a successful readdir so an unreadable dir never
    // poisons the set for its canonical path.
    walkedDirs.add(realDir);
    let dirHasRealContent = false;
    for (const name of names) {
      if (truncated) return;
      const full = path.join(dir, name);
      let st;
      try {
        st = await fsp.stat(full);
      } catch {
        continue;
      }
      visited += 1;
      if (visited > VISIT_BUDGET) {
        truncated = true;
        return;
      }
      if (st.isDirectory()) {
        await walk(full);
        dirHasRealContent = true;
      } else {
        dirHasRealContent = true;
        const dot = name.lastIndexOf('.');
        const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
        if (st.size >= LARGE_FILE_BYTES) {
          candidates.push({
            path: full,
            name,
            size: st.size,
            modified: st.mtimeMs,
            category: 'large',
            reason: `Large file`
          });
        } else if (TEMP_EXTS.has(ext) || TEMP_NAMES.test(name)) {
          candidates.push({
            path: full,
            name,
            size: st.size,
            modified: st.mtimeMs,
            category: 'temp',
            reason: 'Temporary or cache file'
          });
        } else if (now - st.mtimeMs > OLD_FILE_MS) {
          candidates.push({
            path: full,
            name,
            size: st.size,
            modified: st.mtimeMs,
            category: 'old',
            reason: 'Not modified in 180+ days'
          });
        }
      }
    }
    if (!dirHasRealContent && dir !== rootDir) {
      const st = await fsp.stat(dir).catch(() => null);
      if (st) {
        candidates.push({
          path: dir,
          name: path.basename(dir),
          size: 0,
          modified: st.mtimeMs,
          category: 'empty-dir',
          reason: 'Empty folder'
        });
      }
    }
  }

  try {
    const rootStat = await fsp.stat(rootDir);
    if (!rootStat.isDirectory()) return { ok: false, error: 'Not a directory.' };
    await walk(rootDir);
    candidates.sort((a, b) => b.size - a.size);
    return ok({ rootDir, candidates: candidates.slice(0, 500), truncated });
  } catch (err) {
    return fail(err);
  }
}
