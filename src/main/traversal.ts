import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { FileEntry } from '../shared/types';

// ---------------------------------------------------------------------------
// Budgeted, cycle-safe directory traversal.
//
// The analytics/search/cleanup modules already carry their own realpath-keyed
// cycle guards. This is the shared implementation for the *new* intelligence
// layer (Phase 2), so it does not replace or weaken the existing hardening —
// it applies the same protections to new code paths.
// ---------------------------------------------------------------------------

export const DEFAULT_VISIT_BUDGET = 50000;
export const DEFAULT_MAX_DEPTH = 12;

export const SKIP_DIR_NAMES = new Set([
  'node_modules',
  '.git',
  '$Recycle.Bin',
  'System Volume Information'
]);

export interface WalkVisitor {
  onFile?(entry: FileEntry, full: string): void | Promise<void>;
  onDir?(entry: FileEntry, full: string): void | Promise<void>;
}

export interface WalkOptions {
  rootDir: string;
  visitBudget?: number;
  maxDepth?: number;
  /** Directory names (basename, case-insensitive) never descended into. */
  skipNames?: ReadonlySet<string>;
  visitor: WalkVisitor;
  /** Set externally to true to abort early (e.g. cancellation). */
  cancelled?: { value: boolean };
}

export interface WalkSummary {
  visited: number;
  truncated: boolean;
}

export function toFileEntry(full: string, st: { size: number; mtimeMs: number; isDirectory(): boolean }): FileEntry {
  return {
    name: path.basename(full),
    path: full,
    kind: st.isDirectory() ? 'directory' : 'file',
    size: st.size,
    modified: st.mtimeMs
  };
}

/**
 * Walk a directory tree with a visit budget, max depth and realpath-keyed
 * junction/symlink cycle protection. Unreadable directories are skipped
 * silently (permissions, disconnected drives), matching existing behaviour.
 */
export async function walkTree(options: WalkOptions): Promise<WalkSummary> {
  const budget = options.visitBudget ?? DEFAULT_VISIT_BUDGET;
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
  const skip = options.skipNames ?? SKIP_DIR_NAMES;
  const { visitor, cancelled } = options;

  let visited = 0;
  let truncated = false;
  const walkedDirs = new Set<string>();

  async function walk(dir: string, depth: number): Promise<void> {
    if (truncated) return;
    if (cancelled?.value) {
      truncated = true;
      return;
    }
    if (depth > maxDepth) return;

    let realDir: string;
    try {
      realDir = await fsp.realpath(dir);
    } catch {
      realDir = dir;
    }
    if (walkedDirs.has(realDir)) return;
    walkedDirs.add(realDir);

    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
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
      if (visited > budget) {
        truncated = true;
        return;
      }
      const entry = toFileEntry(full, st);
      if (st.isDirectory()) {
        if (skip.has(name.toLowerCase())) continue;
        await visitor.onDir?.(entry, full);
        await walk(full, depth + 1);
      } else {
        await visitor.onFile?.(entry, full);
      }
    }
  }

  await walk(options.rootDir, 0);
  return { visited, truncated };
}
