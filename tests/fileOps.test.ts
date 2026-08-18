import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  validateNewName,
  renameEntry,
  copyEntries,
  moveEntries,
  deleteEntries,
  duplicateEntries,
  checkPasteConflicts,
  trashEntries
} from '../src/main/fileOps';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-fileops-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

async function writeFile(p: string, content = 'hello'): Promise<void> {
  await fsp.mkdir(path.dirname(p), { recursive: true });
  await fsp.writeFile(p, content, 'utf8');
}

async function exists(p: string): Promise<boolean> {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

describe('validateNewName', () => {
  it('rejects empty and whitespace-only names', () => {
    expect(validateNewName('')).not.toBeNull();
    expect(validateNewName('   ')).not.toBeNull();
  });

  it('rejects names with invalid characters', () => {
    expect(validateNewName('a<b')).not.toBeNull();
    expect(validateNewName('a>b')).not.toBeNull();
    expect(validateNewName('a:b')).not.toBeNull();
    expect(validateNewName('a"b')).not.toBeNull();
    expect(validateNewName('a/b')).not.toBeNull();
    expect(validateNewName('a\\b')).not.toBeNull();
    expect(validateNewName('a|b')).not.toBeNull();
    expect(validateNewName('a?b')).not.toBeNull();
    expect(validateNewName('a*b')).not.toBeNull();
  });

  it('rejects Windows reserved device names (case-insensitive)', () => {
    for (const name of ['CON', 'con', 'Prn', 'AUX', 'NUL', 'COM1', 'COM9', 'LPT1', 'LPT9']) {
      expect(validateNewName(name)).not.toBeNull();
    }
  });

  it('rejects names with leading space or trailing space/period', () => {
    expect(validateNewName(' leading.txt')).not.toBeNull();
    expect(validateNewName('trailing ')).not.toBeNull();
    expect(validateNewName('trailing.')).not.toBeNull();
  });

  it('accepts valid names', () => {
    expect(validateNewName('report.txt')).toBeNull();
    expect(validateNewName('My Folder')).toBeNull();
    expect(validateNewName('COM10.txt')).toBeNull();
    expect(validateNewName('ümlaut-2024.md')).toBeNull();
  });
});

describe('renameEntry', () => {
  it('renames a file and returns the new path', async () => {
    const src = p('old.txt');
    await writeFile(src, 'data');
    const res = await renameEntry(src, 'new.txt');
    expect(res.ok).toBe(true);
    expect(res.data).toBe(p('new.txt'));
    await expect(fsp.access(p('new.txt'))).resolves.toBeUndefined();
    await expect(fsp.access(src)).rejects.toThrow();
  });

  it('rejects renaming onto an existing item', async () => {
    const src = p('a.txt');
    await writeFile(src);
    await writeFile(p('b.txt'));
    const res = await renameEntry(src, 'b.txt');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already exists/i);
  });

  it('returns the same path when the name is unchanged', async () => {
    const src = p('a.txt');
    await writeFile(src);
    const res = await renameEntry(src, 'a.txt');
    expect(res.ok).toBe(true);
    expect(res.data).toBe(src);
  });

  it('rejects invalid names', async () => {
    const src = p('a.txt');
    await writeFile(src);
    const res = await renameEntry(src, 'bad<b>name');
    expect(res.ok).toBe(false);
    expect(res.error).not.toBeUndefined();
    // original untouched
    await expect(fsp.access(src)).resolves.toBeUndefined();
  });

  it('reports missing source', async () => {
    const res = await renameEntry(p('missing.txt'), 'x.txt');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/does not exist/i);
  });

  it('refuses to rename protected system paths (case/separator variants)', async () => {
    for (const path of ['C:\\Windows\\win.ini', 'c:\\windows\\system32\\x.dll', 'C:/Windows/foo', 'C:\\']) {
      const res = await renameEntry(path, 'renamed');
      expect(res.ok, `expected ${path} to be blocked`).toBe(false);
      expect(res.error).toMatch(/BLOCKED|protected system location/i);
    }
  });
});

describe('copyEntries', () => {
  it('copies a file into a destination directory', async () => {
    const src = p('file.txt');
    await writeFile(src, 'content');
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    const res = await copyEntries([src], destDir);
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([p('dest', 'file.txt')]);
    expect(await fsp.readFile(p('dest', 'file.txt'), 'utf8')).toBe('content');
  });

  it('prevents copying a folder into itself', async () => {
    const folder = p('folder');
    await fsp.mkdir(folder);
    const res = await copyEntries([folder], folder);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/into itself/i);
  });

  it('prevents copying a folder into one of its subfolders', async () => {
    const folder = p('folder');
    const sub = p('folder', 'sub');
    await fsp.mkdir(sub, { recursive: true });
    const res = await copyEntries([folder], sub);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/into itself/i);
  });

  it('generates unique destination names for repeated copies', async () => {
    const src = p('a.txt');
    await writeFile(src);
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    await copyEntries([src], destDir);
    await copyEntries([src], destDir);
    const third = await copyEntries([src], destDir);
    expect(third.ok).toBe(true);
    // Naming scheme: `a.txt` -> `a - copy.txt` -> `a - copy (2).txt` (the
    // unnumbered `- copy` is the first duplicate; numbered copies start at 2).
    expect(third.data?.pasted).toEqual([p('dest', 'a - copy (2).txt')]);
    await expect(fsp.access(p('dest', 'a.txt'))).resolves.toBeUndefined();
    await expect(fsp.access(p('dest', 'a - copy.txt'))).resolves.toBeUndefined();
    await expect(fsp.access(p('dest', 'a - copy (2).txt'))).resolves.toBeUndefined();
  });

  it('copies directories recursively', async () => {
    const src = p('srcDir');
    await writeFile(p('srcDir', 'nested', 'file.txt'), 'deep');
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    const res = await copyEntries([src], destDir);
    expect(res.ok).toBe(true);
    expect(await fsp.readFile(p('dest', 'srcDir', 'nested', 'file.txt'), 'utf8')).toBe('deep');
  });

  it('rejects a non-directory destination', async () => {
    const src = p('a.txt');
    await writeFile(src);
    const notDir = p('notDir.txt');
    await writeFile(notDir);
    const res = await copyEntries([src], notDir);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not a directory/i);
  });

  it('rejects a missing source', async () => {
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    const res = await copyEntries([p('ghost.txt')], destDir);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no longer exists/i);
  });
});

describe('moveEntries', () => {
  it('moves a file and removes the source', async () => {
    const src = p('a.txt');
    await writeFile(src, 'moveme');
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    const res = await moveEntries([src], destDir);
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([p('dest', 'a.txt')]);
    await expect(fsp.access(p('dest', 'a.txt'))).resolves.toBeUndefined();
    await expect(fsp.access(src)).rejects.toThrow();
  });

  it('no-ops when the source is already in the destination', async () => {
    const src = p('a.txt');
    await writeFile(src);
    const res = await moveEntries([src], tmp);
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([]);
    await expect(fsp.access(src)).resolves.toBeUndefined();
  });

  it('prevents moving a folder into itself', async () => {
    const folder = p('folder');
    await fsp.mkdir(folder);
    const res = await moveEntries([folder], folder);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/into itself/i);
  });

  it('rejects moving onto an existing item', async () => {
    const src = p('a.txt');
    await writeFile(src);
    await writeFile(p('dest', 'a.txt'), 'existing');
    const res = await moveEntries([src], p('dest'));
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already contains/i);
  });

  it('falls back to copy+delete when rename throws EXDEV', async () => {
    const src = p('a.txt');
    await writeFile(src, 'cross-device');
    const destDir = p('dest');
    await fsp.mkdir(destDir);

    const spy = vi
      .spyOn(fsp, 'rename')
      .mockRejectedValue(Object.assign(new Error('EXDEV'), { code: 'EXDEV' }));
    try {
      const res = await moveEntries([src], destDir);
      expect(res.ok).toBe(true);
      expect(res.data?.pasted).toEqual([p('dest', 'a.txt')]);
      // copy happened, source removed
      expect(await fsp.readFile(p('dest', 'a.txt'), 'utf8')).toBe('cross-device');
      await expect(fsp.access(src)).rejects.toThrow();
    } finally {
      spy.mockRestore();
    }
  });

  it('reports a missing source', async () => {
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    const res = await moveEntries([p('ghost.txt')], destDir);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no longer exists/i);
  });

  it('refuses to move protected system paths (case/separator variants)', async () => {
    const destDir = p('dest');
    await fsp.mkdir(destDir);
    for (const src of ['C:\\Windows\\win.ini', 'c:\\windows\\system32\\x.dll', 'C:/Program Files/foo']) {
      const res = await moveEntries([src], destDir);
      expect(res.ok, `expected ${src} to be blocked`).toBe(false);
      expect(res.error).toMatch(/BLOCKED|protected system location/i);
    }
  });
});

describe('deleteEntries', () => {
  it('deletes files and directories recursively', async () => {
    await writeFile(p('a.txt'));
    await writeFile(p('dir', 'nested', 'b.txt'));
    const res = await deleteEntries([p('a.txt'), p('dir')]);
    expect(res.ok).toBe(true);
    expect(await exists(p('a.txt'))).toBe(false);
    expect(await exists(p('dir'))).toBe(false);
  });

  it('tolerates missing paths (force delete)', async () => {
    const res = await deleteEntries([p('ghost.txt')]);
    expect(res.ok).toBe(true);
  });

  it('handles an empty list', async () => {
    const res = await deleteEntries([]);
    expect(res.ok).toBe(true);
  });

  it('refuses to delete protected system paths (drive roots, Windows dir)', async () => {
    const res = await deleteEntries(['C:\\', 'C:\\Windows\\win.ini', 'C:\\Program Files\\x']);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/BLOCKED|protected system location/i);
  });

  it('still deletes normal user files next to protected ones only if all safe', async () => {
    // A protected path anywhere in the batch blocks the whole operation.
    const res = await deleteEntries([p('a.txt'), 'C:\\Windows\\x']);
    expect(res.ok).toBe(false);
  });
});

describe('paste conflict handling (checkPasteConflicts)', () => {
  it('reports conflicts for existing destination names', async () => {
    await writeFile(p('a.txt'));
    await writeFile(p('dest', 'a.txt'));
    const res = await checkPasteConflicts([p('a.txt')], p('dest'));
    expect(res.ok).toBe(true);
    expect(res.data?.conflicts).toHaveLength(1);
    expect(res.data?.conflicts[0].name).toBe('a.txt');
  });

  it('flags sources already in the destination as noops', async () => {
    await writeFile(p('a.txt'));
    const res = await checkPasteConflicts([p('a.txt')], tmp);
    expect(res.ok).toBe(true);
    expect(res.data?.conflicts).toHaveLength(0);
    expect(res.data?.noops).toContain(p('a.txt'));
  });

  it('rejects a non-directory destination', async () => {
    await writeFile(p('a.txt'));
    await writeFile(p('notDir.txt'));
    const res = await checkPasteConflicts([p('a.txt')], p('notDir.txt'));
    expect(res.ok).toBe(false);
  });
});

describe('conflict-aware copy/move strategies', () => {
  it('copy with keep-both creates a uniquely named duplicate', async () => {
    await writeFile(p('a.txt'), 'new');
    await writeFile(p('dest', 'a.txt'), 'old');
    const res = await copyEntries([p('a.txt')], p('dest'), 'keep-both');
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([p('dest', 'a - copy.txt')]);
    expect(await fsp.readFile(p('dest', 'a.txt'), 'utf8')).toBe('old');
  });

  it('copy with replace overwrites the existing item', async () => {
    await writeFile(p('a.txt'), 'new');
    await writeFile(p('dest', 'a.txt'), 'old');
    const res = await copyEntries([p('a.txt')], p('dest'), 'replace');
    expect(res.ok).toBe(true);
    expect(await fsp.readFile(p('dest', 'a.txt'), 'utf8')).toBe('new');
  });

  it('copy with skip leaves the existing item untouched', async () => {
    await writeFile(p('a.txt'), 'new');
    await writeFile(p('dest', 'a.txt'), 'old');
    const res = await copyEntries([p('a.txt')], p('dest'), 'skip');
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([]);
    expect(await fsp.readFile(p('dest', 'a.txt'), 'utf8')).toBe('old');
  });

  it('copy with cancel fails without touching the destination', async () => {
    await writeFile(p('a.txt'), 'new');
    await writeFile(p('dest', 'a.txt'), 'old');
    const res = await copyEntries([p('a.txt')], p('dest'), 'cancel');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/already contains/i);
    expect(await fsp.readFile(p('dest', 'a.txt'), 'utf8')).toBe('old');
  });

  it('move with keep-both renames the source into the destination', async () => {
    await writeFile(p('a.txt'), 'moving');
    await writeFile(p('dest', 'a.txt'), 'existing');
    const res = await moveEntries([p('a.txt')], p('dest'), 'keep-both');
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([p('dest', 'a - copy.txt')]);
    await expect(fsp.access(p('a.txt'))).rejects.toThrow();
  });
});

describe('trashEntries (Recycle Bin)', () => {
  it('refuses protected system paths', async () => {
    const res = await trashEntries(['C:\\', 'C:\\Windows\\win.ini']);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/BLOCKED|protected system location/i);
  });

  it('reports per-path failures without crashing when Electron is unavailable', async () => {
    // In a vitest environment there is no Electron shell API — the operation
    // must degrade to a per-path failure report, never a throw.
    const file = p('a.txt');
    await writeFile(file);
    const res = await trashEntries([file]);
    expect(res.ok).toBe(true);
    expect(res.data?.moved).toHaveLength(0);
    expect(res.data?.failed).toHaveLength(1);
    expect(res.data?.failed[0].path).toBe(file);
  });
});

describe('duplicateEntries', () => {
  it('duplicates a file with a unique name', async () => {
    const src = p('a.txt');
    await writeFile(src, 'dup');
    const res = await duplicateEntries([src]);
    expect(res.ok).toBe(true);
    expect(res.data?.created).toEqual([p('a - copy.txt')]);
    expect(await fsp.readFile(p('a - copy.txt'), 'utf8')).toBe('dup');
  });

  it('duplicates directories recursively', async () => {
    await writeFile(p('folder', 'nested', 'file.txt'), 'deep');
    const res = await duplicateEntries([p('folder')]);
    expect(res.ok).toBe(true);
    expect(res.data?.created).toEqual([p('folder - copy')]);
    expect(await fsp.readFile(p('folder - copy', 'nested', 'file.txt'), 'utf8')).toBe('deep');
  });
});
