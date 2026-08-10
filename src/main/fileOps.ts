import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { FileEntry, OperationResult } from '../shared/types';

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

async function copyRecursive(src: string, dest: string, ancestorRealpaths: Set<string>): Promise<void> {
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
        await copyRecursive(path.join(src, child), path.join(dest, child), ancestorRealpaths);
      }
    } finally {
      ancestorRealpaths.delete(realSrc);
    }
  } else {
    await fsp.copyFile(src, dest);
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

export async function renameEntry(p: string, newName: string): Promise<OperationResult<string>> {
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

export async function copyEntries(
  sources: string[],
  destDir: string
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
      const dest = await uniqueDestination(destDir, path.basename(src), dirFlag);
      await copyRecursive(src, dest, new Set());
      pasted.push(dest);
    }
    return ok({ pasted });
  } catch (err) {
    return fail(err);
  }
}

export async function moveEntries(
  sources: string[],
  destDir: string
): Promise<OperationResult<{ pasted: string[] }>> {
  try {
    if (!(await isDirectory(destDir))) return { ok: false, error: 'Destination is not a directory.' };
    const pasted: string[] = [];
    for (const src of sources) {
      if (!(await exists(src))) {
        return { ok: false, error: `Source no longer exists: ${path.basename(src)}` };
      }
      if (path.dirname(src) === destDir) continue;
      if (sameOrDescendant(src, destDir)) {
        return { ok: false, error: 'Cannot move a folder into itself.' };
      }
      const dest = path.join(destDir, path.basename(src));
      if (await exists(dest)) {
        return { ok: false, error: `Destination already contains ${path.basename(src)}.` };
      }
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

export async function deleteEntries(paths: string[]): Promise<OperationResult> {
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
