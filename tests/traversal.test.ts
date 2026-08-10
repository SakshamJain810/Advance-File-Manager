import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { search } from '../src/main/search';
import { analyzeDirectory, findCleanupCandidates } from '../src/main/analytics';
import { copyEntries, duplicateEntries } from '../src/main/fileOps';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-cycle-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

/**
 * Create a directory junction (Windows) or symlink (POSIX) named `link`
 * pointing at `target`, so recursive traversal would loop forever without
 * cycle protection. Returns true if the link was created.
 */
async function tryCreateLoopLink(link: string, target: string): Promise<boolean> {
  try {
    await fsp.symlink(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    return true;
  } catch {
    // Junction/symlink creation can be restricted; skip the loop assertions.
    return false;
  }
}

describe('search cycle protection', () => {
  it('terminates when a junction points back at an ancestor', async () => {
    await fsp.mkdir(p('docs'), { recursive: true });
    await fsp.writeFile(p('docs', 'target.txt'), 'found me');
    const loop = await tryCreateLoopLink(p('docs', 'loop'), p('docs'));
    if (!loop) return; // cannot create links here — nothing to assert

    const res = await search({ rootDir: tmp, query: 'target', maxDepth: 20, limit: 100 });
    expect(res.ok).toBe(true);
    expect(res.data?.totalFound).toBe(1);
    expect(res.data?.matches.map((m) => m.path)).toEqual([p('docs', 'target.txt')]);
  });
});

describe('analytics cycle protection', () => {
  it('analyzeDirectory terminates and does not double-count through a junction', async () => {
    await fsp.mkdir(p('docs'), { recursive: true });
    await fsp.writeFile(p('docs', 'a.txt'), 'a');
    await fsp.writeFile(p('docs', 'b.txt'), 'b');
    const loop = await tryCreateLoopLink(p('docs', 'loop'), p('docs'));
    if (!loop) return;

    const res = await analyzeDirectory(tmp);
    expect(res.ok).toBe(true);
    expect(res.data?.totalFiles).toBe(2);
    // docs + the `loop` junction entry itself (a visible directory) are
    // counted, but the loop is NOT descended into — files are never double-counted.
    expect(res.data?.totalDirs).toBe(2);
    expect(res.data?.truncated).toBe(false);
  });

  it('findCleanupCandidates terminates through a junction loop', async () => {
    await fsp.mkdir(p('docs'), { recursive: true });
    await fsp.writeFile(p('docs', 'big.bin'), 'x'.repeat(100 * 1024 * 1024));
    const loop = await tryCreateLoopLink(p('docs', 'loop'), p('docs'));
    if (!loop) return;

    const res = await findCleanupCandidates(tmp);
    expect(res.ok).toBe(true);
    // The 100MB file is found exactly once despite the loop.
    expect(res.data?.candidates.filter((c) => c.name === 'big.bin')).toHaveLength(1);
    expect(res.data?.truncated).toBe(false);
  });
});

describe('recursive copy cycle protection', () => {
  it('copyEntries does not loop forever when the source contains a junction back to itself', async () => {
    const src = p('src');
    await fsp.mkdir(src);
    await fsp.writeFile(p('src', 'file.txt'), 'data');
    const loop = await tryCreateLoopLink(p('src', 'loop'), src);
    if (!loop) return;

    const dest = p('dest');
    await fsp.mkdir(dest);
    const res = await copyEntries([src], dest);
    expect(res.ok).toBe(true);
    expect(res.data?.pasted).toEqual([p('dest', 'src')]);
    // Real content copied; the cyclic junction must not have blown up.
    expect(await fsp.readFile(p('dest', 'src', 'file.txt'), 'utf8')).toBe('data');
  });

  it('duplicateEntries does not loop forever on a self-referential junction', async () => {
    const src = p('src');
    await fsp.mkdir(src);
    await fsp.writeFile(p('src', 'file.txt'), 'data');
    const loop = await tryCreateLoopLink(p('src', 'loop'), src);
    if (!loop) return;

    const res = await duplicateEntries([src]);
    expect(res.ok).toBe(true);
    expect(res.data?.created).toEqual([p('src - copy')]);
    expect(await fsp.readFile(p('src - copy', 'file.txt'), 'utf8')).toBe('data');
  });

  it('copyEntries still copies a real sibling dir when a junction points at it', async () => {
    // src contains a real dir `real` and a junction `jn` -> `real`. The
    // ancestor-chain cycle guard must NOT skip the real dir; both destinations
    // must exist with full content.
    const src = p('src');
    await fsp.mkdir(p('src', 'real'), { recursive: true });
    await fsp.writeFile(p('src', 'real', 'file.txt'), 'data');
    const jn = await tryCreateLoopLink(p('src', 'jn'), p('src', 'real'));
    if (!jn) return;

    const dest = p('dest');
    await fsp.mkdir(dest);
    const res = await copyEntries([src], dest);
    expect(res.ok).toBe(true);
    expect(await fsp.readFile(p('dest', 'src', 'real', 'file.txt'), 'utf8')).toBe('data');
  });
});
