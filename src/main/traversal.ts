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

/**
 * OS-created legacy junction aliases (lowercase). They are junctions to
 * canonical locations that a tree walk reaches through their real path
 * (Documents and Settings → C:\Users, Application Data → AppData\Roaming,
 * My Documents → Documents, …).
 *
 * Following an alias FIRST poisons the realpath-keyed visited set: the
 * canonical dir's realpath is marked walked before it is ever enumerated, so
 * its whole subtree is silently skipped. Concretely, on a drive-root walk
 * `C:\Documents and Settings` (readdir throws EPERM) resolves to `C:\Users`
 * and marks it walked; when the real `C:\Users` is reached the visited set
 * kills the descent — the drive walk finds nothing under the user profile.
 */
export const LEGACY_JUNCTION_ALIASES = new Set([
  'documents and settings',
  'application data',
  'local settings',
  'my documents',
  'nethood',
  'printhood',
  'recent',
  'sendto',
  'start menu',
  'templates',
  'cookies',
  'history'
]);

/**
 * True when `literalPath` is one of the legacy junction aliases (i.e. its
 * realpath differs from the literal path). A genuine user folder that merely
 * shares the name resolves to itself and is walked normally.
 */
export function isLegacyJunctionAlias(literalPath: string, realPath: string): boolean {
  if (realPath.toLowerCase() === literalPath.toLowerCase()) return false;
  return LEGACY_JUNCTION_ALIASES.has(path.basename(literalPath).toLowerCase());
}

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
    if (isLegacyJunctionAlias(dir, realDir)) return;
    if (walkedDirs.has(realDir)) return;

    let names: string[];
    try {
      names = await fsp.readdir(dir);
    } catch {
      return;
    }
    // Mark walked only AFTER a successful readdir: an unreadable dir must not
    // poison the set for its canonical path (the alias case above).
    walkedDirs.add(realDir);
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
