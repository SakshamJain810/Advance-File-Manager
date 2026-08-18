import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { search } from '../src/main/search';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-search-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function p(...parts: string[]): string {
  return path.join(tmp, ...parts);
}

async function writeFile(rel: string, size: number, mtimeMs: number): Promise<void> {
  const full = p(rel);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, Buffer.alloc(size, 0x61));
  await fsp.utimes(full, new Date(mtimeMs), new Date(mtimeMs));
}

const OLD = Date.now() - 40 * 24 * 60 * 60 * 1000; // 40 days ago
const RECENT = Date.now() - 60 * 60 * 1000; // 1 hour ago

describe('conventional search filters', () => {
  it('filters by extension', async () => {
    await writeFile('a.txt', 100, RECENT);
    await writeFile('b.pdf', 200, RECENT);
    const res = await search({ rootDir: tmp, query: '', ext: 'txt' });
    expect(res.ok).toBe(true);
    const names = (res.data?.matches ?? []).map((e) => e.name).sort();
    expect(names).toEqual(['a.txt']);
  });

  it('treats a "*.ext" query as an extension filter (Explorer syntax)', async () => {
    await writeFile('report.pdf', 500, RECENT);
    await writeFile('report.txt', 500, RECENT);
    const res = await search({ rootDir: tmp, query: '*.pdf' });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['report.pdf']);
  });

  it('filters by minimum size', async () => {
    await writeFile('small.txt', 100, RECENT);
    await writeFile('big.txt', 5000, RECENT);
    const res = await search({ rootDir: tmp, query: '', minSize: 1000 });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['big.txt']);
  });

  it('filters by maximum size', async () => {
    await writeFile('small.txt', 100, RECENT);
    await writeFile('big.txt', 5000, RECENT);
    const res = await search({ rootDir: tmp, query: '', maxSize: 1000 });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['small.txt']);
  });

  it('filters by modified date window', async () => {
    await writeFile('old.txt', 100, OLD);
    await writeFile('fresh.txt', 100, RECENT);
    // Only files modified within the last 7 days.
    const res = await search({
      rootDir: tmp,
      query: '',
      minModified: Date.now() - 7 * 24 * 60 * 60 * 1000
    });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['fresh.txt']);
  });

  it('combines extension and size filters', async () => {
    await writeFile('small.txt', 100, RECENT);
    await writeFile('big.txt', 5000, RECENT);
    await writeFile('big.pdf', 5000, RECENT);
    const res = await search({ rootDir: tmp, query: '', ext: 'txt', minSize: 1000 });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['big.txt']);
  });
});

describe('search — path normalization and OneDrive-style roots', () => {
  // A OneDrive-backed folder is a perfectly normal directory on NTFS (the
  // reparse point lives on the root, not the child). The search engine must
  // accept the child path, work with forward-slash input, and never crash on
  // an unreadable subdirectory (Files-On-Demand offline files).

  it('traverses a nested OneDrive-style root directory', async () => {
    await writeFile('OneDrive/Documents/GOOGLE/notes.txt', 50, RECENT);
    await writeFile('OneDrive/Documents/GOOGLE/report.pdf', 500, RECENT);
    const root = p('OneDrive', 'Documents', 'GOOGLE');
    const res = await search({ rootDir: root, query: '', ext: 'txt' });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['notes.txt']);
  });

  it('searches a root passed with forward slashes', async () => {
    await writeFile('a/b/c/keep.txt', 50, RECENT);
    const root = p('a', 'b', 'c').replace(/\\/g, '/');
    const res = await search({ rootDir: root, query: '', ext: 'txt' });
    expect(res.ok).toBe(true);
    expect((res.data?.matches ?? []).map((e) => e.name)).toEqual(['keep.txt']);
  });

  it('handles a nonexistent root without throwing (empty result, ok)', async () => {
    // Existing contract: unreadable/missing roots are skipped silently and
    // yield an empty result rather than terminating the search with an error.
    const res = await search({ rootDir: p('no', 'such', 'dir'), query: '' });
    expect(res.ok).toBe(true);
    expect(res.data?.totalFound ?? 0).toBe(0);
  });

  it('skips unreadable subdirectories instead of failing the whole search (offline files)', async () => {
    await writeFile('good.txt', 50, RECENT);
    const locked = p('offline');
    await fsp.mkdir(locked, { recursive: true });
    // chmod 000 makes readdir fail on POSIX; on Windows we cannot reliably
    // make readdir fail, so this only asserts the engine survives the attempt.
    try {
      await fsp.chmod(locked, 0o000);
    } catch {
      // Windows: permission bits are mostly advisory — still run the search.
    }
    const res = await search({ rootDir: tmp, query: '', ext: 'txt' });
    expect(res.ok).toBe(true);
    // 'good.txt' is found regardless; the search never throws on the locked dir.
    expect((res.data?.matches ?? []).map((e) => e.name)).toContain('good.txt');
  });
});
