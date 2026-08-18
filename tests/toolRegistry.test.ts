import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createDefaultRegistry, createDefaultDeps } from '../src/main/agent/toolRegistry';
import type { ToolDeps } from '../src/main/agent/toolRegistry';
import type { DriveInfo } from '../src/shared/agentTypes';
import type { SearchResult } from '../src/shared/types';

let tmp: string;
let registry: ReturnType<typeof createDefaultRegistry>;

beforeEach(() => {
  registry = createDefaultRegistry();
});

describe('registry structure', () => {
  it('registers all required tools', () => {
    const names = registry.listNames();
    const required = [
      'list_directory',
      'get_file_info',
      'search_files',
      'search_by_extension',
      'search_by_size',
      'search_by_date',
      'get_folder_stats',
      'get_disk_usage',
      'find_duplicates',
      'find_large_files',
      'find_old_files',
      'find_empty_folders',
      'find_empty_folders_pc',
      'find_largest_folders_pc',
      'find_cleanup_candidates_pc',
      'preview_file',
      'get_recent_files',
      'create_folder',
      'rename',
      'copy',
      'move',
      'delete',
      'duplicate',
      'open_file',
      'open_folder',
      'list_drives',
      'get_home_directory',
      'resolve_path'
    ];
    for (const name of required) {
      expect(names, `missing tool ${name}`).toContain(name);
    }
  });

  it('every tool has metadata (category, risk, description)', () => {
    for (const def of registry.list()) {
      expect(def.description.length).toBeGreaterThan(0);
      expect(def.category).toBeTruthy();
      expect(def.risk).toBeTruthy();
    }
  });

  it('rejects unknown tools', async () => {
    const res = await registry.execute('not_a_tool' as never, {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/unknown tool/i);
  });

  it('rejects missing required args', async () => {
    const res = await registry.execute('create_folder', {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/missing required argument/i);
  });

  it('rejects mistyped args', async () => {
    const res = await registry.execute('create_folder', { path: 123, name: 'x' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/must be a string/i);
  });

  it('rejects string[] args that are not string arrays', async () => {
    const res = await registry.execute('delete', { paths: ['ok', 42] });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/array of strings/i);
  });
});

describe('read tools', () => {
  it('lists a directory through the existing fileOps service', async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-tools-'));
    await fsp.writeFile(path.join(tmp, 'a.txt'), 'hi');
    const res = await registry.execute('list_directory', { path: tmp });
    expect(res.ok).toBe(true);
    const data = res.data as { name: string; path: string }[];
    expect(data.some((e) => e.name === 'a.txt')).toBe(true);
  });

  it('returns file info via stat', async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-tools-'));
    const file = path.join(tmp, 'info.txt');
    await fsp.writeFile(file, 'hello world');
    const res = await registry.execute('get_file_info', { path: file });
    expect(res.ok).toBe(true);
    expect((res.data as { kind: string }).kind).toBe('file');
    expect((res.data as { size: number }).size).toBe(11);
  });

  it('resolves relative paths against a base', async () => {
    const res = await registry.execute('resolve_path', { path: 'sub/../file.txt', base: 'C:\\x' });
    expect(res.ok).toBe(true);
    // path.resolve normalizes the traversal within the base.
    expect((res.data as { resolved: string }).resolved).toBe('C:\\x\\file.txt');
  });

  it('returns home directory', async () => {
    const res = await registry.execute('get_home_directory', {});
    expect(res.ok).toBe(true);
    expect((res.data as { home: string }).home).toBe(os.homedir());
  });
});

describe('action tools', () => {
  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-tools-'));
  });
  afterEach(async () => {
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  it('creates a folder with validation', async () => {
    const res = await registry.execute('create_folder', { path: tmp, name: 'AI Projects' });
    expect(res.ok).toBe(true);
    await expect(fsp.access(path.join(tmp, 'AI Projects'))).resolves.toBeUndefined();
  });

  it('rejects invalid folder names', async () => {
    const res = await registry.execute('create_folder', { path: tmp, name: 'bad<name>' });
    expect(res.ok).toBe(false);
  });

  it('copies and moves via the existing fileOps service', async () => {
    const copySrc = path.join(tmp, 'a.txt');
    await fsp.writeFile(copySrc, 'data');
    const moveSrc = path.join(tmp, 'b.txt');
    await fsp.writeFile(moveSrc, 'move-me');
    const dest = path.join(tmp, 'dest');
    await fsp.mkdir(dest);

    const copied = await registry.execute('copy', { sources: [copySrc], destinationDir: dest });
    expect(copied.ok).toBe(true);
    await expect(fsp.access(path.join(dest, 'a.txt'))).resolves.toBeUndefined();

    const moved = await registry.execute('move', { sources: [moveSrc], destinationDir: dest });
    expect(moved.ok).toBe(true);
    await expect(fsp.access(moveSrc)).rejects.toThrow();
  });

  it('renames through the existing service', async () => {
    const src = path.join(tmp, 'old.txt');
    await fsp.writeFile(src, 'x');
    const res = await registry.execute('rename', { path: src, newName: 'new.txt' });
    expect(res.ok).toBe(true);
    await expect(fsp.access(path.join(tmp, 'new.txt'))).resolves.toBeUndefined();
  });

  it('duplicates with a unique name', async () => {
    const src = path.join(tmp, 'a.txt');
    await fsp.writeFile(src, 'dup');
    const res = await registry.execute('duplicate', { paths: [src] });
    expect(res.ok).toBe(true);
    await expect(fsp.access(path.join(tmp, 'a - copy.txt'))).resolves.toBeUndefined();
  });
});

describe('default deps', () => {
  it('open_file falls back cleanly outside Electron', async () => {
    const deps = createDefaultDeps();
    const err = await deps.shellOpen('C:\\whatever.txt');
    expect(typeof err).toBe('string');
  });
});

describe('search_pc — whole-PC traversal', () => {
  function drive(letter: string, available: boolean): DriveInfo {
    return { letter, path: `${letter}:\\`, label: `${letter}:`, available };
  }

  function entry(name: string, size = 10, modified = 1700000000000) {
    return { name, path: `C:\\${name}`, kind: 'file' as const, size, modified };
  }

  function searchResult(over: Partial<SearchResult> = {}): { ok: true; data: SearchResult } {
    return {
      ok: true,
      data: {
        query: '',
        rootDir: 'C:\\',
        roots: ['C:\\'],
        matches: [],
        totalFound: 0,
        hasMore: false,
        complete: true,
        cancelled: false,
        truncated: false,
        inaccessibleCount: 0,
        scannedItems: 0,
        scannedDirs: 0,
        ...over
      }
    };
  }

  it('searches every available drive + OneDrive roots in ONE traversal and reports searched/skipped drives', async () => {
    const searchMock = vi.fn();
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', true), drive('D', true), drive('E', false)]),
      getOneDriveRoots: () => Promise.resolve([{ name: 'OneDrive', path: 'C:\\Users\\me\\OneDrive' }]),
      search: searchMock.mockResolvedValue(
        searchResult({ matches: [entry('a.pdf')], roots: ['C:\\', 'D:\\', 'C:\\Users\\me\\OneDrive'], totalFound: 1 })
      )
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('search_pc', { ext: 'pdf', limit: 100 });
    expect(res.ok).toBe(true);
    const data = res.data as { matches: unknown[]; drivesSearched: string[]; skippedDrives: string[]; totalFound: number };
    expect(data.matches).toHaveLength(1);
    expect(data.totalFound).toBe(1);
    expect(data.drivesSearched).toEqual(['C:', 'D:']);
    // E is unavailable — reported as skipped, never treated as searched.
    expect(data.skippedDrives).toEqual(['E:']);
    // One traversal with ALL roots (drives + the real OneDrive root) — never a
    // per-drive cap that could silently drop matches from a full PC scan.
    const called = searchMock.mock.calls[0][0] as { roots: string[]; ext: string };
    expect(called.roots).toEqual(['C:\\', 'D:\\', 'C:\\Users\\me\\OneDrive']);
    expect(called.ext).toBe('pdf');
  });

  it('forwards filters natively (no post-filter) and reports the real total', async () => {
    const searchMock = vi.fn();
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', true)]),
      getOneDriveRoots: () => Promise.resolve([]),
      search: searchMock.mockResolvedValue(searchResult({ matches: [entry('big.txt', 500)], totalFound: 1 }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('search_pc', { minSize: 100, limit: 100 });
    expect(res.ok).toBe(true);
    const called = searchMock.mock.calls[0][0] as { roots: string[]; minSize: number };
    expect(called.minSize).toBe(100);
    expect((res.data as { matches: { name: string }[] }).matches.map((m) => m.name)).toEqual(['big.txt']);
  });

  it('reports honest completion state (partial/inaccessible) from the engine', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', true)]),
      getOneDriveRoots: () => Promise.resolve([]),
      search: () => Promise.resolve(searchResult({ matches: [], totalFound: 0, complete: false, truncated: true, inaccessibleCount: 3 }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('search_pc', {});
    expect(res.ok).toBe(true);
    const data = res.data as { complete: boolean; truncated: boolean; inaccessibleCount: number; cancelled: boolean };
    expect(data.complete).toBe(false);
    expect(data.truncated).toBe(true);
    expect(data.inaccessibleCount).toBe(3);
    expect(data.cancelled).toBe(false);
  });

  it('does not fail when OneDrive discovery fails', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', true)]),
      getOneDriveRoots: () => Promise.reject(new Error('discovery failed')),
      search: () => Promise.resolve(searchResult({ roots: ['C:\\'] }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('search_pc', {});
    expect(res.ok).toBe(true);
    expect((res.data as { roots: string[] }).roots).toEqual(['C:\\']);
  });

  it('returns an honest empty result when no drive is accessible (no fallback)', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', false)]),
      getOneDriveRoots: () => Promise.resolve([]),
      search: vi.fn()
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('search_pc', {});
    expect(res.ok).toBe(true);
    const data = res.data as { matches: unknown[]; totalFound: number; drivesSearched: string[]; skippedDrives: string[] };
    expect(data.matches).toEqual([]);
    expect(data.totalFound).toBe(0);
    expect(data.drivesSearched).toEqual([]);
    expect(data.skippedDrives).toEqual(['C:']);
    expect(deps.search).not.toHaveBeenCalled();
  });
});

describe('whole-PC aggregation tools', () => {
  function drive(letter: string, available: boolean): DriveInfo {
    return { letter, path: `${letter}:\\`, label: `${letter}:`, available };
  }

  it('find_empty_folders_pc aggregates empty folders across drives and reports skipped ones', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () =>
        Promise.resolve([drive('C', true), drive('D', true), drive('E', false)]),
      emptyFolders: vi.fn((dir: string) => {
        if (dir === 'C:\\') return Promise.resolve([{ name: 'c-empty', path: 'C:\\c-empty', kind: 'directory' as const, size: 0, modified: 0 }]);
        if (dir === 'D:\\') return Promise.resolve([{ name: 'd-empty', path: 'D:\\d-empty', kind: 'directory' as const, size: 0, modified: 0 }]);
        return Promise.resolve([]);
      })
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('find_empty_folders_pc', {});
    expect(res.ok).toBe(true);
    const data = res.data as { folders: unknown[]; drivesSearched: string[]; skippedDrives: string[] };
    expect(data.folders).toHaveLength(2);
    expect(data.drivesSearched).toEqual(['C:', 'D:']);
    expect(data.skippedDrives).not.toContain('E:');
  });

  it('find_largest_folders_pc sorts aggregated folders by size descending', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      getDrives: () => Promise.resolve([drive('C', true), drive('D', true)]),
      largestFolders: vi.fn((dir: string) => {
        if (dir === 'C:\\') return Promise.resolve({ folders: [{ path: 'C:\\big', name: 'big', size: 50, fileCount: 1 }], truncated: false });
        return Promise.resolve({ folders: [{ path: 'D:\\huge', name: 'huge', size: 500, fileCount: 2 }], truncated: false });
      })
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('find_largest_folders_pc', { limit: 10 });
    expect(res.ok).toBe(true);
    const data = res.data as { folders: { name: string; size: number }[] };
    expect(data.folders.map((f) => f.name)).toEqual(['huge', 'big']);
  });
});

describe('protected system paths — rename and move', () => {
  it('refuses to rename a protected path before touching the filesystem', async () => {
    const res = await registry.execute('rename', { path: 'C:\\Windows\\win.ini', newName: 'x.ini' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/BLOCKED|protected system location/i);
  });

  it('refuses to move a protected path before touching the filesystem', async () => {
    const res = await registry.execute('move', {
      sources: ['C:\\Windows\\win.ini'],
      destinationDir: 'C:\\Users\\me'
    });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/BLOCKED|protected system location/i);
  });
});

describe('delete tool — protected system paths', () => {
  it('refuses to delete protected paths before touching the filesystem', async () => {
    const res = await registry.execute('delete', { paths: ['C:\\', 'C:\\Users\\me\\a.txt'] });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/BLOCKED|protected system location/i);
  });

  it('still allows deleting normal user paths', async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-tools-'));
    const f = path.join(tmp, 'a.txt');
    await fsp.writeFile(f, 'x');
    const res = await registry.execute('delete', { paths: [f] });
    expect(res.ok).toBe(true);
  });
});
