import { describe, expect, it, vi, beforeEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Mock electron before importing the module under test (it only uses app.getPath).
const tmpUserData = path.join(os.tmpdir(), `afm-content-index-test-${process.pid}`);
vi.mock('electron', () => ({
  app: { getPath: () => tmpUserData }
}));

import { rebuildIndex, searchContent, clearIndex, indexStats } from '../src/main/contentIndex';

async function makeDir(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-content-fixture-'));
  await fsp.mkdir(path.join(tmpUserData), { recursive: true });
  return dir;
}

async function write(root: string, rel: string, content: string): Promise<void> {
  const full = path.join(root, rel);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content, 'utf8');
}

beforeEach(async () => {
  await fsp.rm(tmpUserData, { recursive: true, force: true });
  await fsp.mkdir(tmpUserData, { recursive: true });
});

describe('content index', () => {
  it('indexes text files and finds content matches with why-terms', async () => {
    const root = await makeDir();
    await write(root, 'notes.md', 'Kubernetes migration plan for the database.');
    await write(root, 'other.txt', 'nothing interesting here');
    const built = await rebuildIndex(root);
    expect(built.ok).toBe(true);
    expect(built.data?.files).toBe(2);

    const res = await searchContent('Kubernetes migration', 100, root);
    expect(res.ok).toBe(true);
    expect(res.data?.totalFound).toBe(1);
    const match = res.data?.matches[0];
    expect(match?.name).toBe('notes.md');
    expect(match?.matchedTerms).toContain('kubernetes');
    expect(match?.snippet).toContain('Kubernetes');

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('re-extracts only changed files (incremental) and drops deleted ones', async () => {
    const root = await makeDir();
    await write(root, 'a.md', 'alpha database note');
    await write(root, 'b.md', 'beta');
    await rebuildIndex(root);

    // Change a's content (same size trick: touch mtime via rewrite).
    await write(root, 'a.md', 'alpha kubernetes note');
    const built2 = await rebuildIndex(root);
    expect(built2.ok).toBe(true);

    const res = await searchContent('kubernetes', 100, root);
    expect(res.data?.totalFound).toBe(1);
    expect(res.data?.matches[0].name).toBe('a.md');

    // Delete b — a rebuild should drop it from the index.
    await fsp.rm(path.join(root, 'b.md'));
    await rebuildIndex(root);
    const stats = await indexStats();
    expect(stats.ok).toBe(true);
    expect(stats.data?.files).toBe(1);

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('excludes protected system directories from indexing', async () => {
    const root = await makeDir();
    // Simulate a "Windows" folder (protected by name).
    await write(root, 'Windows/System32/secret.txt', 'kubernetes inside system');
    await write(root, 'user.txt', 'kubernetes in user space');
    await rebuildIndex(root);

    const res = await searchContent('kubernetes', 100, root);
    expect(res.ok).toBe(true);
    expect(res.data?.totalFound).toBe(1);
    expect(res.data?.matches[0].name).toBe('user.txt');

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('searches only within the requested scope', async () => {
    const root = await makeDir();
    const sub = path.join(root, 'sub');
    await fsp.mkdir(sub, { recursive: true });
    await write(root, 'top.md', 'kubernetes top level');
    await write(sub, 'deep.md', 'kubernetes deep inside');
    await rebuildIndex(root);

    const scoped = await searchContent('kubernetes', 100, sub);
    expect(scoped.data?.totalFound).toBe(1);
    expect(scoped.data?.matches[0].name).toBe('deep.md');

    await fsp.rm(root, { recursive: true, force: true });
  });

  it('clearIndex resets everything', async () => {
    const root = await makeDir();
    await write(root, 'a.md', 'kubernetes note');
    await rebuildIndex(root);
    await clearIndex();
    const stats = await indexStats();
    expect(stats.data?.files).toBe(0);
    await fsp.rm(root, { recursive: true, force: true });
  });

  it('returns an honest error for an empty/unsupported query', async () => {
    const root = await makeDir();
    await write(root, 'a.md', 'hello world');
    await rebuildIndex(root);
    const res = await searchContent('a b', 100, root);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('No searchable terms');
    await fsp.rm(root, { recursive: true, force: true });
  });
});
