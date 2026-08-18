import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import type { FileEntry } from '../../shared/types';
import type {
  ActivitySummary,
  DuplicateGroup,
  FileTypeSlice,
  FolderSize,
  FolderStats
} from '../../shared/agentTypes';
import { analyzeDirectory } from '../analytics';
import { SKIP_DIR_NAMES, isLegacyJunctionAlias, walkTree, type WalkSummary } from '../traversal';

// ---------------------------------------------------------------------------
// Filesystem intelligence: typed, reusable computations consumed by the agent,
// analytics, dashboard and the future visualization UI. Where an existing
// implementation already exists (analyzeDirectory), it is reused rather than
// duplicated.
// ---------------------------------------------------------------------------

const DEFAULT_KEEP = 10;

export async function folderStats(dir: string): Promise<FolderStats> {
  const res = await analyzeDirectory(dir);
  if (!res.ok || !res.data) {
    return { path: dir, totalSize: 0, fileCount: 0, dirCount: 0, truncated: false };
  }
  return {
    path: dir,
    totalSize: res.data.totalSize,
    fileCount: res.data.totalFiles,
    dirCount: res.data.totalDirs,
    truncated: res.data.truncated
  };
}

export async function largestFiles(dir: string, n = DEFAULT_KEEP): Promise<FileEntry[]> {
  const res = await analyzeDirectory(dir);
  return res.ok && res.data ? res.data.largestFiles.slice(0, n) : [];
}

export async function recentFiles(dir: string, n = DEFAULT_KEEP): Promise<FileEntry[]> {
  const res = await analyzeDirectory(dir);
  return res.ok && res.data ? res.data.recentFiles.slice(0, n) : [];
}

export async function extensionDistribution(dir: string): Promise<FileTypeSlice[]> {
  const res = await analyzeDirectory(dir);
  if (!res.ok || !res.data) return [];
  const total = res.data.totalSize || 1;
  return res.data.byExtension.map((e) => ({
    ext: e.ext,
    count: e.count,
    size: e.size,
    percentage: Math.round((e.size / total) * 1000) / 10
  }));
}

// ---------------------------------------------------------------------------
// Largest folders (cumulative size of each directory, top-N)
// ---------------------------------------------------------------------------

export async function largestFolders(dir: string, n = DEFAULT_KEEP): Promise<{ folders: FolderSize[]; truncated: boolean }> {
  const sizes = new Map<string, { size: number; files: number }>();
  let truncated = false;

  const sum = await walkTree({
    rootDir: dir,
    visitor: {
      onFile(entry) {
        const parent = path.dirname(entry.path);
        const cur = sizes.get(parent) ?? { size: 0, files: 0 };
        cur.size += entry.size;
        cur.files += 1;
        sizes.set(parent, cur);
      },
      onDir(entry) {
        sizes.set(entry.path, { size: 0, files: 0 });
      }
    }
  });
  truncated = sum.truncated;

  // Roll child sizes up into ancestors. `sizes` is a Map, so iteration follows
  // insertion order, which is pre-order (parents before children). Iterating in
  // reverse guarantees children are rolled into their parent before the parent
  // is rolled into *its* parent — otherwise 3+ level nesting undercounts.
  const folders: FolderSize[] = [];
  for (const [p, v] of sizes) {
    folders.push({ path: p, name: path.basename(p) || p, size: v.size, fileCount: v.files });
  }
  for (let i = folders.length - 1; i >= 0; i -= 1) {
    const f = folders[i];
    const agg = sizes.get(f.path);
    if (!agg) continue;
    // Roll the child's *aggregated* size (direct files + descendants already
    // rolled in) up into its parent.
    const parent = path.dirname(f.path);
    const holder = sizes.get(parent);
    if (holder && holder !== agg) {
      holder.size += agg.size;
      holder.files += agg.files;
    }
  }

  const finalSizes = folders
    .map((f) => {
      const agg = sizes.get(f.path) ?? { size: 0, files: 0 };
      return { ...f, size: agg.size, fileCount: agg.files };
    })
    .filter((f) => f.path !== dir)
    .sort((a, b) => b.size - a.size)
    .slice(0, n);

  return { folders: finalSizes, truncated };
}

// ---------------------------------------------------------------------------
// Old / temp / empty / activity
// ---------------------------------------------------------------------------

export async function oldFiles(dir: string, days = 180): Promise<FileEntry[]> {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const matches: FileEntry[] = [];
  await walkTree({
    rootDir: dir,
    visitor: {
      onFile(entry) {
        if (entry.modified < cutoff) matches.push(entry);
      }
    }
  });
  return matches.sort((a, b) => a.modified - b.modified).slice(0, 500);
}

const TEMP_EXTS = new Set(['tmp', 'temp', 'bak', 'old', 'swp', 'log', 'dmp', 'chk']);
const TEMP_NAMES = /^(~|thumbs\.db$|\.ds_store$|desktop\.ini$)/i;

export async function tempFiles(dir: string): Promise<FileEntry[]> {
  const matches: FileEntry[] = [];
  await walkTree({
    rootDir: dir,
    visitor: {
      onFile(entry) {
        const dot = entry.name.lastIndexOf('.');
        const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
        if (TEMP_EXTS.has(ext) || TEMP_NAMES.test(entry.name)) matches.push(entry);
      }
    }
  });
  return matches.sort((a, b) => b.size - a.size).slice(0, 500);
}

export async function emptyFolders(dir: string): Promise<FileEntry[]> {
  // A folder is empty when readdir yields nothing. Same hardening as the rest
  // of the traversal layer: realpath-keyed cycle guard + visit budget so
  // junctions/symlink loops can never recurse forever.
  const empties: FileEntry[] = [];
  const walkedDirs = new Set<string>();
  let visited = 0;
  let truncated = false;
  const BUDGET = 50000;

  const walk = async (d: string): Promise<void> => {
    if (truncated) return;
    let realDir: string;
    try {
      realDir = await fsp.realpath(d);
    } catch {
      realDir = d;
    }
    // Legacy junction alias (eg C:\Documents and Settings → C:\Users): its
    // canonical location is walked through the real path; following the alias
    // first poisons the visited set so the canonical dir is never descended.
    if (isLegacyJunctionAlias(d, realDir)) return;
    if (walkedDirs.has(realDir)) return;

    let names: string[];
    try {
      names = await fsp.readdir(d);
    } catch {
      return;
    }
    // Mark walked only after a successful readdir so an unreadable dir never
    // poisons the set for its canonical path.
    walkedDirs.add(realDir);
    if (names.length === 0) {
      const st = await fsp.stat(d).catch(() => null);
      if (st) {
        empties.push({ name: path.basename(d) || d, path: d, kind: 'directory', size: 0, modified: st.mtimeMs });
      }
      return;
    }
    for (const name of names) {
      if (truncated) return;
      if (SKIP_DIR_NAMES.has(name.toLowerCase())) continue;
      const full = path.join(d, name);
      const st = await fsp.stat(full).catch(() => null);
      if (!st?.isDirectory()) continue;
      visited += 1;
      if (visited > BUDGET) {
        truncated = true;
        return;
      }
      await walk(full);
    }
  };
  await walk(dir);
  return empties.slice(0, 500);
}

export async function activitySummary(dir: string): Promise<ActivitySummary> {
  const now = Date.now();
  const DAY = 24 * 60 * 60 * 1000;
  const summary: ActivitySummary = { last24h: 0, last7d: 0, last30d: 0, older: 0, totalFiles: 0 };
  await walkTree({
    rootDir: dir,
    visitor: {
      onFile(entry) {
        summary.totalFiles += 1;
        const age = now - entry.modified;
        if (age <= DAY) summary.last24h += 1;
        else if (age <= 7 * DAY) summary.last7d += 1;
        else if (age <= 30 * DAY) summary.last30d += 1;
        else summary.older += 1;
      }
    }
  });
  return summary;
}

// ---------------------------------------------------------------------------
// Duplicate candidates: group by size, then content hash within size groups.
// Large files are fingerprinted by first+last 64 KB to keep it budget-safe.
// ---------------------------------------------------------------------------

const HASH_SMALL_CAP = 1024 * 1024; // 1 MB — hash fully
const HASH_CHUNK = 64 * 1024;

async function fingerprint(filePath: string, size: number): Promise<string> {
  const fh = await fsp.open(filePath, 'r');
  try {
    const hash = createHash('sha256');
    if (size <= HASH_SMALL_CAP) {
      const buf = Buffer.alloc(size || 1);
      await fh.read(buf, 0, buf.length, 0);
      hash.update(buf);
    } else {
      const head = Buffer.alloc(HASH_CHUNK);
      await fh.read(head, 0, HASH_CHUNK, 0);
      hash.update(head);
      const tail = Buffer.alloc(HASH_CHUNK);
      await fh.read(tail, 0, HASH_CHUNK, Math.max(0, size - HASH_CHUNK));
      hash.update(tail);
    }
    return hash.digest('hex');
  } finally {
    await fh.close();
  }
}

export async function duplicateCandidates(dir: string): Promise<DuplicateGroup[]> {
  const bySize = new Map<number, FileEntry[]>();
  let summary: WalkSummary = { visited: 0, truncated: false };
  summary = await walkTree({
    rootDir: dir,
    visitor: {
      onFile(entry) {
        if (entry.size === 0) return;
        const list = bySize.get(entry.size);
        if (list) list.push(entry);
        else bySize.set(entry.size, [entry]);
      }
    }
  });

  const groups: DuplicateGroup[] = [];
  for (const [size, files] of bySize) {
    if (files.length < 2) continue;
    const byHash = new Map<string, FileEntry[]>();
    for (const f of files.slice(0, 200)) {
      let hash: string;
      try {
        hash = await fingerprint(f.path, size);
      } catch {
        continue;
      }
      const list = byHash.get(hash);
      if (list) list.push(f);
      else byHash.set(hash, [f]);
    }
    for (const [hash, hashFiles] of byHash) {
      if (hashFiles.length < 2) continue;
      const totalSize = hashFiles.reduce((a, f) => a + f.size, 0);
      groups.push({ size, hash, files: hashFiles, totalSize });
    }
  }
  void summary;
  return groups.sort((a, b) => b.totalSize - a.totalSize).slice(0, 50);
}
