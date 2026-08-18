import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { ConflictStrategy, FileEntry, OperationResult, PasteConflictReport } from '../shared/types';

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'ENOENT') return 'Path does not exist.';
    if (e.code === 'EACCES' || e.code === 'EPERM') return 'Permission denied.';
    if (e.code === 'EEXIST') return 'Destination already exists.';
    return e.message;
  }
  return 'Unknown filesystem error.';
}

export function ok<T>(data?: T): OperationResult<T> {
  return data === undefined ? { ok: true } : { ok: true, data };
}

export function fail<T>(err: unknown): OperationResult<T> {
  return { ok: false, error: errorMessage(err) };
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fsp.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

function sameOrDescendant(src: string, dest: string): boolean {
  const rel = path.relative(src, dest);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function uniqueDestination(dir: string, name: string, isDirName: boolean): Promise<string> {
  const ext = isDirName ? '' : path.extname(name);
  const stem = isDirName ? name : name.slice(0, name.length - ext.length);
  let dest = path.join(dir, name);
  if (!(await exists(dest))) return dest;
  let i = 1;
  for (;;) {
    dest = path.join(dir, i === 1 ? `${stem} - copy${ext}` : `${stem} - copy (${i})${ext}`);
    if (!(await exists(dest))) return dest;
    i += 1;
  }
}

async function copyRecursive(
  src: string,
  dest: string,
  ancestorRealpaths: Set<string>,
  exclusive = false
): Promise<void> {
  // Cycle protection for Windows junctions / symlinks: if this directory's real
  // path is already on the current recursion chain, it points back at an
  // ancestor and must not be followed (that would recurse forever). We only
  // track the ancestor chain (added when descending, removed when returning) so
  // that a junction to a *sibling* directory is still copied faithfully.
  let realSrc: string;
  try {
    realSrc = await fsp.realpath(src);
  } catch {
    realSrc = src;
  }
  const st = await fsp.stat(src);
  if (st.isDirectory()) {
    if (ancestorRealpaths.has(realSrc)) return;
    ancestorRealpaths.add(realSrc);
    try {
      await fsp.mkdir(dest, { recursive: true });
      for (const child of await fsp.readdir(src)) {
        await copyRecursive(path.join(src, child), path.join(dest, child), ancestorRealpaths, exclusive);
      }
    } finally {
      ancestorRealpaths.delete(realSrc);
    }
  } else {
    // Keep Both: COPYFILE_EXCL + retry with a fresh unique name closes the
    // race where a file appears between the preflight check and the copy — the
    // name is re-negotiated live instead of silently overwriting anything.
    if (exclusive) {
      let attempt = dest;
      for (;;) {
        try {
          await fsp.copyFile(src, attempt, fsp.constants.COPYFILE_EXCL);
          return;
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
          attempt = await uniqueDestination(path.dirname(attempt), path.basename(attempt), false);
        }
      }
    } else {
      await fsp.copyFile(src, dest);
    }
  }
}

export async function listDirectory(dir: string): Promise<OperationResult<FileEntry[]>> {
  try {
    const names = await fsp.readdir(dir);
    const entries: FileEntry[] = [];
    for (const name of names) {
      const full = path.join(dir, name);
      try {
        const st = await fsp.stat(full);
        entries.push({
          name,
          path: full,
          kind: st.isDirectory() ? 'directory' : 'file',
          size: st.size,
          modified: st.mtimeMs
        });
      } catch {
        // entry vanished between readdir and stat; skip
      }
    }
    entries.sort((a, b) =>
      a.kind !== b.kind
        ? a.kind === 'directory'
          ? -1
          : 1
        : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    );
    return ok(entries);
  } catch (err) {
    return fail(err);
  }
}

export function validateNewName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'Name cannot be empty.';
  if (/[<>:"/\\|?*-]/.test(trimmed)) {
    return 'Name contains invalid characters.';
  }
  if (name.startsWith(' ') || name.endsWith('.') || name.endsWith(' ')) {
    return 'Name cannot start with a space or end with a space or period.';
  }
  const base = trimmed.split('.')[0].toUpperCase();
  const reserved = [
    'CON',
    'PRN',
    'AUX',
    'NUL',
    'COM1',
    'COM2',
    'COM3',
    'COM4',
    'COM5',
    'COM6',
    'COM7',
    'COM8',
    'COM9',
    'LPT1',
    'LPT2',
    'LPT3',
    'LPT4',
    'LPT5',
    'LPT6',
    'LPT7',
    'LPT8',
    'LPT9'
  ];
  if (reserved.includes(base)) return 'Name is reserved by Windows.';
  return null;
}

export async function createFolder(parent: string, name: string): Promise<OperationResult<string>> {
  const invalid = validateNewName(name);
  if (invalid) return { ok: false, error: invalid };
  try {
    const dest = path.join(parent, name.trim());
    await fsp.mkdir(dest, { recursive: false });
    return ok(dest);
  } catch (err) {
    return fail(err);
  }
}

/**
 * Create an empty file in `parent`. The filename is validated (invalid
 * characters, reserved Windows names) and path.join keeps every result inside
 * the requested directory — a traversal attempt like "..\\evil.txt" fails
 * validation, and even a valid name can never escape `parent` via join.
 * The 'wx' flag refuses to overwrite an existing file, so a name conflict is
 * reported honestly instead of silently clobbering data.
 */
export async function createFile(parent: string, name: string): Promise<OperationResult<string>> {
  const invalid = validateNewName(name);
  if (invalid) return { ok: false, error: invalid };
  const trimmed = name.trim();
  try {
    const dest = path.join(parent, trimmed);
    if (await exists(dest)) {
      return { ok: false, error: 'An item with this name already exists.' };
    }
    await fsp.writeFile(dest, '', { flag: 'wx' });
    return ok(dest);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'EEXIST') return { ok: false, error: 'An item with this name already exists.' };
    return fail(err);
  }
}

export async function renameEntry(p: string, newName: string): Promise<OperationResult<string>> {
  if (isProtectedDeletePath(p)) {
    return { ok: false, error: `BLOCKED: ${p} is a protected system location and will never be renamed.` };
  }
  const invalid = validateNewName(newName);
  if (invalid) return { ok: false, error: invalid };
  try {
    const dest = path.join(path.dirname(p), newName.trim());
    if (dest === p) return ok(p);
    if (await exists(dest)) {
      return { ok: false, error: 'An item with this name already exists.' };
    }
    await fsp.rename(p, dest);
    return ok(dest);
  } catch (err) {
    return fail(err);
  }
}

/**
 * Which destination paths already exist for a set of sources. Used by the
 * paste flow to offer Replace / Skip / Keep Both / Cancel instead of silently
 * overwriting user data.
 */
export async function checkPasteConflicts(
  sources: string[],
  destDir: string
): Promise<OperationResult<PasteConflictReport>> {
  try {
    if (!(await isDirectory(destDir))) return { ok: false, error: 'Destination is not a directory.' };
    const conflicts = [];
    const noops: string[] = [];
    for (const src of sources) {
      if (!(await exists(src))) continue;
      if (path.dirname(src) === destDir) {
        noops.push(src); // already in the destination — nothing to do
        continue;
      }
      const dest = path.join(destDir, path.basename(src));
      if (await exists(dest)) {
        conflicts.push({ source: src, dest, name: path.basename(src) });
      }
    }
    return ok({ conflicts, noops });
  } catch (err) {
    return fail(err);
  }
}

async function resolveDestination(destDir: string, name: string, dirFlag: boolean, strategy: ConflictStrategy): Promise<{ dest: string; skip: boolean }> {
  const plain = path.join(destDir, name);
  if (!(await exists(plain))) return { dest: plain, skip: false };
  switch (strategy) {
    case 'skip':
      return { dest: plain, skip: true };
    case 'replace':
      await fsp.rm(plain, { recursive: true, force: true });
      return { dest: plain, skip: false };
    case 'cancel':
      throw new Error(`Destination already contains ${name}.`);
    case 'keep-both':
    default:
      return { dest: await uniqueDestination(destDir, name, dirFlag), skip: false };
  }
}

export async function copyEntries(
  sources: string[],
  destDir: string,
  conflictStrategy: ConflictStrategy = 'keep-both'
): Promise<OperationResult<{ pasted: string[] }>> {
  try {
    if (!(await isDirectory(destDir))) return { ok: false, error: 'Destination is not a directory.' };
    const pasted: string[] = [];
    for (const src of sources) {
      if (!(await exists(src))) {
        return { ok: false, error: `Source no longer exists: ${path.basename(src)}` };
      }
      const dirFlag = await isDirectory(src);
      if (dirFlag && sameOrDescendant(src, destDir)) {
        return { ok: false, error: 'Cannot paste a folder into itself.' };
      }
      const resolved = await resolveDestination(destDir, path.basename(src), dirFlag, conflictStrategy);
      if (resolved.skip) continue;
      await copyRecursive(src, resolved.dest, new Set(), conflictStrategy === 'keep-both');
      pasted.push(resolved.dest);
    }
    return ok({ pasted });
  } catch (err) {
    return fail(err);
  }
}

export async function moveEntries(
  sources: string[],
  destDir: string,
  conflictStrategy: ConflictStrategy = 'cancel'
): Promise<OperationResult<{ pasted: string[] }>> {
  try {
    if (!(await isDirectory(destDir))) return { ok: false, error: 'Destination is not a directory.' };
    const pasted: string[] = [];
    for (const src of sources) {
      if (isProtectedDeletePath(src)) {
        return { ok: false, error: `BLOCKED: ${src} is a protected system location and will never be moved.` };
      }
      if (!(await exists(src))) {
        return { ok: false, error: `Source no longer exists: ${path.basename(src)}` };
      }
      if (path.dirname(src) === destDir) continue;
      if (sameOrDescendant(src, destDir)) {
        return { ok: false, error: 'Cannot move a folder into itself.' };
      }
      const resolved = await resolveDestination(destDir, path.basename(src), await isDirectory(src), conflictStrategy);
      if (resolved.skip) continue;
      const dest = resolved.dest;
      try {
        await fsp.rename(src, dest);
      } catch (err) {
        const e = err as NodeJS.ErrnoException;
        if (e.code === 'EXDEV') {
          await copyRecursive(src, dest, new Set());
          await fsp.rm(src, { recursive: true, force: true });
        } else {
          throw err;
        }
      }
      pasted.push(dest);
    }
    return ok({ pasted });
  } catch (err) {
    return fail(err);
  }
}

/**
 * Move paths to the Windows Recycle Bin using Electron's real OS trash API.
 * Never silently escalates to permanent deletion — a failed trash is reported
 * so the caller can decide. Returns per-path failures.
 */
export async function trashEntries(
  paths: string[]
): Promise<OperationResult<{ moved: string[]; failed: { path: string; error: string }[] }>> {
  for (const p of paths) {
    if (isProtectedDeletePath(p)) {
      return { ok: false, error: `BLOCKED: ${p} is a protected system location and will never be trashed.` };
    }
  }
  const moved: string[] = [];
  const failed: { path: string; error: string }[] = [];
  for (const p of paths) {
    try {
      // Lazy require so fileOps stays testable outside Electron.
      const { shell } = require('electron') as { shell: { trashItem(p: string): Promise<void> } };
      await shell.trashItem(p);
      moved.push(p);
    } catch (err) {
      failed.push({ path: p, error: err instanceof Error ? err.message : 'Could not move to Recycle Bin.' });
    }
  }
  return { ok: true, data: { moved, failed } };
}

// Defense in depth: the delete tool already blocks protected paths via the
// safety layer; this guard protects every other call site (UI delete, cleanup
// view, drag-to-trash) so a drive root or the Windows folder can never be
// removed accidentally.
const PROTECTED_DELETE_ROOTS = ['\\windows', '\\program files', '\\program files (x86)', '\\programdata', '\\$recycle.bin', '\\system volume information'];

function isProtectedDeletePath(p: string): boolean {
  // Normalize separators (C:/Windows === C:\\Windows) and strip trailing
  // slashes so every spelling of a protected path maps to the same key.
  const trimmed = p.trim().replace(/[\\/]+$/, '').replace(/\//g, '\\');
  // Drive roots ("C:", "C:\\") are always protected.
  if (/^[a-z]:\\?$/i.test(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  const prefix = lower.match(/^[a-z]:\\?/i)?.[0].toLowerCase() ?? '';
  const rest = lower.slice(prefix.length).replace(/^[\\/]+/, '');
  for (const root of PROTECTED_DELETE_ROOTS) {
    if (rest === root.slice(1) || rest.startsWith(root.slice(1) + '\\')) return true;
  }
  return /^windows([\\/]|$)/.test(rest);
}

export async function deleteEntries(paths: string[]): Promise<OperationResult> {
  for (const p of paths) {
    if (isProtectedDeletePath(p)) {
      return { ok: false, error: `BLOCKED: ${p} is a protected system location and will never be deleted.` };
    }
  }
  try {
    for (const p of paths) {
      await fsp.rm(p, { recursive: true, force: true });
    }
    return ok();
  } catch (err) {
    return fail(err);
  }
}

export async function duplicateEntries(paths: string[]): Promise<OperationResult<{ created: string[] }>> {
  try {
    const created: string[] = [];
    for (const src of paths) {
      if (!(await exists(src))) {
        return { ok: false, error: `Item no longer exists: ${path.basename(src)}` };
      }
      const dirFlag = await isDirectory(src);
      const dest = await uniqueDestination(path.dirname(src), path.basename(src), dirFlag);
      await copyRecursive(src, dest, new Set());
      created.push(dest);
    }
    return ok({ created });
  } catch (err) {
    return fail(err);
  }
}
