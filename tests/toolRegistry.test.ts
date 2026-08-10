import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createDefaultRegistry, createDefaultDeps } from '../src/main/agent/toolRegistry';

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
