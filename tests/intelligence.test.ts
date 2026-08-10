import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  folderStats,
  largestFolders,
  duplicateCandidates,
  emptyFolders,
  oldFiles,
  activitySummary,
  extensionDistribution
} from '../src/main/agent/intelligence';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-intel-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

async function write(p: string, content: string): Promise<string> {
  const full = path.join(tmp, p);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content);
  return full;
}

describe('folderStats', () => {
  it('counts files, dirs and total size', async () => {
    await write('a.txt', '12345');
    await write('sub/b.txt', '1234567890');
    const stats = await folderStats(tmp);
    expect(stats.fileCount).toBe(2);
    expect(stats.dirCount).toBeGreaterThanOrEqual(1);
    expect(stats.totalSize).toBe(15);
  });
});

describe('extensionDistribution', () => {
  it('slices by extension with percentage', async () => {
    await write('a.txt', '12345');
    await write('b.md', '12345');
    const slices = await extensionDistribution(tmp);
    const txt = slices.find((s) => s.ext === 'txt');
    const md = slices.find((s) => s.ext === 'md');
    expect(txt?.count).toBe(1);
    expect(md?.count).toBe(1);
    expect((txt?.percentage ?? 0) + (md?.percentage ?? 0)).toBeCloseTo(100, 0);
  });
});

describe('largestFolders', () => {
  it('rolls child sizes up into parents', async () => {
    await write('big/file.bin', 'x'.repeat(1000));
    await write('big/deep/nested.txt', 'y'.repeat(500));
    await write('small.txt', 'z'.repeat(10));
    const { folders } = await largestFolders(tmp, 10);
    const big = folders.find((f) => path.basename(f.path) === 'big');
    expect(big).toBeDefined();
    expect(big!.size).toBe(1500);
  });

  it('rolls up three levels of nesting (grandchildren included)', async () => {
    await write('rootdir/deep/leaf/nested.bin', 'x'.repeat(400));
    await write('rootdir/mid.txt', 'y'.repeat(100));
    const { folders } = await largestFolders(tmp, 10);
    const rootdir = folders.find((f) => path.basename(f.path) === 'rootdir');
    expect(rootdir).toBeDefined();
    // 400 (nested.bin) + 100 (mid.txt) — grandchild must roll all the way up.
    expect(rootdir!.size).toBe(500);
  });
});

describe('duplicateCandidates', () => {
  it('groups identical content by size and hash', async () => {
    await write('a.txt', 'duplicate-content');
    await write('copy/b.txt', 'duplicate-content');
    await write('c.txt', 'different');
    const groups = await duplicateCandidates(tmp);
    expect(groups.length).toBe(1);
    expect(groups[0].files.length).toBe(2);
    expect(groups[0].totalSize).toBe('duplicate-content'.length * 2);
  });

  it('ignores unique files', async () => {
    await write('a.txt', 'one');
    await write('b.txt', 'two');
    const groups = await duplicateCandidates(tmp);
    expect(groups.length).toBe(0);
  });
});

describe('emptyFolders', () => {
  it('finds empty folders only', async () => {
    await write('full/x.txt', 'x');
    await fsp.mkdir(path.join(tmp, 'empty'), { recursive: true });
    const empties = await emptyFolders(tmp);
    const names = empties.map((e) => path.basename(e.path));
    expect(names).toContain('empty');
    expect(names).not.toContain('full');
  });
});

describe('oldFiles', () => {
  it('respects the age threshold', async () => {
    const oldFile = await write('old.txt', 'x');
    await write('new.txt', 'x');
    const past = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    await fsp.utimes(oldFile, past, past);
    const old = await oldFiles(tmp, 7);
    expect(old.map((e) => path.basename(e.path))).toEqual(['old.txt']);
  });
});

describe('activitySummary', () => {
  it('buckets by recency', async () => {
    const old = await write('old.txt', 'x');
    await write('new.txt', 'x');
    const past = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000);
    await fsp.utimes(old, past, past);
    const summary = await activitySummary(tmp);
    expect(summary.totalFiles).toBe(2);
    expect(summary.last24h).toBe(1);
    expect(summary.older).toBe(1);
  });
});
