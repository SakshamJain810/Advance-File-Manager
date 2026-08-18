import { describe, expect, it, vi, beforeEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { matchMemory, type FileMemoryEntry } from '../src/shared/memoryTypes';

// Mock electron before importing the main-process module.
const tmpUserData = path.join(os.tmpdir(), `afm-file-memory-test-${process.pid}`);
vi.mock('electron', () => ({
  app: { getPath: () => tmpUserData }
}));

import {
  addMemory,
  listMemory,
  updateMemory,
  removeMemory,
  clearMemory,
  resolveMemoryPath,
  resolveMemoryDetailed,
  removeMemoryByLabel,
  validateMemoryPath,
  verifyMemoryPaths
} from '../src/main/fileMemory';

function entry(partial: Partial<FileMemoryEntry>): FileMemoryEntry {
  return {
    id: partial.id ?? 'm1',
    type: partial.type ?? 'location_hint',
    label: partial.label ?? 'AI projects',
    path: partial.path ?? null,
    note: partial.note ?? '',
    disabled: partial.disabled ?? false,
    createdAt: 0,
    updatedAt: 0,
    stale: partial.stale ?? false,
    lastVerified: partial.lastVerified ?? null
  };
}

beforeEach(async () => {
  await fsp.rm(tmpUserData, { recursive: true, force: true });
  await fsp.mkdir(tmpUserData, { recursive: true });
});

describe('matchMemory — pure matching', () => {
  const entries = [
    entry({ id: 'a', label: 'AI projects', path: 'D:\\Projects' }),
    entry({ id: 'b', label: 'Screenshots', path: 'C:\\Users\\me\\Screenshots' }),
    entry({ id: 'c', label: 'Old stuff', disabled: true, path: 'C:\\old' })
  ];

  it('matches by label and skips disabled entries', () => {
    const m = matchMemory('ai projects', entries);
    expect(m.length).toBe(1);
    expect(m[0].entry.id).toBe('a');
    expect(m[0].score).toBe(1);
  });

  it('does not return disabled entries', () => {
    const m = matchMemory('old stuff', entries);
    expect(m).toEqual([]);
  });

  it('supports type filtering', () => {
    const prefs = [entry({ id: 'p', type: 'preference', label: 'always sort by size' })];
    const m = matchMemory('sort', prefs, 'preference');
    expect(m.length).toBe(1);
    const m2 = matchMemory('sort', prefs, 'location_hint');
    expect(m2).toEqual([]);
  });

  it('partial label match gets a lower score', () => {
    const m = matchMemory('project', entries);
    expect(m[0].score).toBeLessThan(1);
    expect(m[0].score).toBeGreaterThan(0);
  });

  it('no match returns empty', () => {
    expect(matchMemory('nothing', entries)).toEqual([]);
  });
});

describe('file memory store (main process)', () => {
  it('adds and lists typed memory entries', async () => {
    const added = await addMemory({ type: 'location_hint', label: 'AI projects', path: 'D:\\Projects', note: 'usually here' });
    expect(added.ok).toBe(true);
    const listed = await listMemory();
    expect(listed.ok).toBe(true);
    expect(listed.data?.length).toBe(1);
    expect(listed.data?.[0].label).toBe('AI projects');
  });

  it('rejects missing labels honestly', async () => {
    const res = await addMemory({ type: 'preference', label: '   ' });
    expect(res.ok).toBe(false);
  });

  it('updates and disables entries', async () => {
    const added = await addMemory({ type: 'location_hint', label: 'Projects' });
    const id = added.data!.id;
    await updateMemory(id, { disabled: true });
    const listed = await listMemory();
    expect(listed.data?.[0].disabled).toBe(true);
    await updateMemory(id, { label: 'AI Projects' });
    const again = await listMemory();
    expect(again.data?.[0].label).toBe('AI Projects');
  });

  it('removes and clears', async () => {
    await addMemory({ type: 'preference', label: 'one' });
    await addMemory({ type: 'preference', label: 'two' });
    let listed = await listMemory();
    expect(listed.data?.length).toBe(2);
    await removeMemory(listed.data![0].id);
    listed = await listMemory();
    expect(listed.data?.length).toBe(1);
    await clearMemory();
    listed = await listMemory();
    expect(listed.data?.length).toBe(0);
  });

  it('resolveMemoryPath only returns real existing directories', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-mem-dir-'));
    await addMemory({ type: 'location_hint', label: 'Workspace', path: tmp });
    const resolved = await resolveMemoryPath('workspace');
    expect(resolved.ok).toBe(true);
    expect(resolved.data).toBe(tmp);
    await fsp.rm(tmp, { recursive: true, force: true });

    // After the directory is gone, resolution must return null (never stale).
    const stale = await resolveMemoryPath('workspace');
    expect(stale.ok).toBe(true);
    expect(stale.data).toBeNull();
  });
});

describe('Phase 19 — path validation (never saves a fake path)', () => {
  it('accepts real absolute Windows paths', () => {
    expect(validateMemoryPath('D:\\Projects')).toBe('D:\\Projects');
    expect(validateMemoryPath('C:/Users/me/Desktop')).toBe('C:/Users/me/Desktop');
    expect(validateMemoryPath('\\\\.\\UNCShare\\folder')).toBe('\\\\.\\UNCShare\\folder');
  });

  it('rejects relative paths, bare words and traversal', () => {
    expect(validateMemoryPath('Projects')).toBeNull();
    expect(validateMemoryPath('my resume')).toBeNull();
    expect(validateMemoryPath('../evil')).toBeNull();
    expect(validateMemoryPath('C:\\Users\\..\\evil')).toBeNull();
    expect(validateMemoryPath('')).toBeNull();
    expect(validateMemoryPath('C:\\bad<name>')).toBeNull();
    expect(validateMemoryPath('C:\\bad|pipe')).toBeNull();
  });

  it('addMemory refuses invalid paths before saving', async () => {
    const bad = await addMemory({ type: 'location_hint', label: 'evil', path: '../evil' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/invalid path/i);
    const listed = await listMemory();
    expect(listed.data?.length ?? 0).toBe(0);
  });

  it('updateMemory also re-validates a changed path', async () => {
    const added = await addMemory({ type: 'location_hint', label: 'OK', path: 'D:\\Projects' });
    const res = await updateMemory(added.data!.id, { path: '..\\escape' });
    expect(res.ok).toBe(false);
    const still = await listMemory();
    expect(still.data?.[0].path).toBe('D:\\Projects');
  });
});

describe('Phase 19 — stale detection and honest verification', () => {
  it('marks a remembered path stale when it disappears (never redirects)', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-mem-stale-'));
    await addMemory({ type: 'location_hint', label: 'Temp dir', path: tmp });
    await fsp.rm(tmp, { recursive: true, force: true });
    const listed = await listMemory();
    expect(listed.data?.[0].stale).toBe(true);
    // The resolution result says stale explicitly — never a different path.
    const detailed = await resolveMemoryDetailed('temp dir');
    expect(detailed.status).toBe('stale');
    expect(detailed.path).toBeNull();
    expect(detailed.entry?.label).toBe('Temp dir');
  });

  it('verifyMemoryPaths re-checks against the real filesystem', async () => {
    const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-mem-verify-'));
    await addMemory({ type: 'location_hint', label: 'Live', path: tmp });
    const res = await verifyMemoryPaths();
    expect(res.ok).toBe(true);
    const live = res.data?.find((e) => e.label === 'Live');
    expect(live?.stale).toBe(false);
    expect(typeof live?.lastVerified).toBe('number');
  });
});

describe('Phase 19 — ambiguity is never guessed', () => {
  it('equal-score matches return an explicit ambiguous state', async () => {
    const tmp1 = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-amb-1-'));
    const tmp2 = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-amb-2-'));
    await addMemory({ type: 'location_hint', label: 'Projects alpha', path: tmp1 });
    await addMemory({ type: 'location_hint', label: 'Projects beta', path: tmp2 });
    // The query is a substring of BOTH labels → equal score → ambiguous.
    const res = await resolveMemoryDetailed('projects');
    expect(res.status).toBe('ambiguous');
    expect(res.path).toBeNull();
    expect(res.candidates.length).toBe(2);
  });

  it('removeMemoryByLabel requires a unique match', async () => {
    await addMemory({ type: 'location_hint', label: 'Resume final', path: 'D:\\Docs\\resume.pdf' });
    await addMemory({ type: 'location_hint', label: 'Resume backup', path: 'D:\\Backup\\resume.pdf' });
    const res = await removeMemoryByLabel('resume');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/multiple/i);
    const listed = await listMemory();
    expect(listed.data?.length).toBe(2);

    const exact = await removeMemoryByLabel('Resume final');
    expect(exact.ok).toBe(true);
    const again = await listMemory();
    expect(again.data?.length).toBe(1);
  });

  it('removeMemoryByLabel reports a missing memory honestly', async () => {
    const res = await removeMemoryByLabel('nonexistent thing');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no saved memory/i);
  });
});
