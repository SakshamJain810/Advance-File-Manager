import { describe, it, expect } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseIntent } from '../src/main/agent/intent';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

describe('parseIntent — examples from the spec', () => {
  it('Find large videos on D:', () => {
    const r = parseIntent('Find large videos on D:');
    expect(r.kind).toBe('find_large_files');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });

  it('Find duplicate files.', () => {
    const r = parseIntent('Find duplicate files.');
    expect(r.kind).toBe('find_duplicates');
  });

  it('Show me files I haven\'t opened recently.', () => {
    const r = parseIntent("Show me files I haven't opened recently.");
    expect(r.kind).toBe('find_old_files');
  });

  it('How much space is my Downloads folder using?', () => {
    const r = parseIntent('How much space is my Downloads folder using?');
    expect(r.kind).toBe('folder_stats');
    expect(r.criteria?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('Find all PDFs related to projects.', () => {
    const r = parseIntent('Find all PDFs related to projects.');
    expect(r.kind).toBe('search');
    expect(r.criteria?.ext).toBe('pdf');
    expect(r.criteria?.query).toBe('projects');
  });

  it('Create a folder called AI Projects.', () => {
    const r = parseIntent('Create a folder called AI Projects.', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('create_folder');
    expect(r.targetName).toBe('AI Projects');
    expect(r.targetPath).toBe('C:\\work');
  });

  it('Move these files to D:\\Projects.', () => {
    const r = parseIntent('Move these files to D:\\Projects.', {
      selectedFiles: ['C:\\a.txt', 'C:\\b.txt']
    });
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe('D:\\Projects');
  });

  it('Find folders consuming the most space.', () => {
    const r = parseIntent('Find folders consuming the most space.');
    expect(r.kind).toBe('find_largest_folders');
  });

  it('Show me what can safely be cleaned.', () => {
    const r = parseIntent('Show me what can safely be cleaned.');
    expect(r.kind).toBe('cleanup');
  });
});

describe('parseIntent — structured criteria', () => {
  it('Find videos larger than 1GB', () => {
    const r = parseIntent('Find videos larger than 1GB');
    expect(r.kind).toBe('find_large_files');
    expect(r.criteria?.minSize).toBe(GB);
  });

  it('Find files modified this week', () => {
    const r = parseIntent('Find files modified this week');
    expect(r.kind).toBe('search');
    expect(r.criteria?.minModified).toBeGreaterThan(Date.now() - 8 * 24 * 60 * 60 * 1000);
    expect(r.criteria?.minModified).toBeLessThanOrEqual(Date.now());
  });

  it('Find PDFs in D drive — search, not move', () => {
    const r = parseIntent('Find PDFs in D drive');
    expect(r.kind).toBe('search');
    expect(r.criteria?.ext).toBe('pdf');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });

  it('Find files containing invoice', () => {
    const r = parseIntent('Find files containing invoice');
    expect(r.kind).toBe('search');
    expect(r.criteria?.query).toBe('invoice');
  });

  it('Find files older than 30 days', () => {
    const r = parseIntent('Find files older than 30 days');
    expect(r.kind).toBe('find_old_files');
  });

  it('Files larger than 500 MB', () => {
    const r = parseIntent('Files larger than 500 MB');
    expect(r.kind).toBe('find_large_files');
    expect(r.criteria?.minSize).toBe(500 * MB);
  });

  it('Find all ZIP files — bare extension word', () => {
    const r = parseIntent('Find all ZIP files', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('search');
    expect(r.criteria?.ext).toBe('zip');
    expect(r.criteria?.rootDir).toBe('C:\\work');
  });

  it('Find all MP4 files — bare extension word', () => {
    const r = parseIntent('Find all MP4 files');
    expect(r.criteria?.ext).toBe('mp4');
  });

  it('Find all Excel files — category alias', () => {
    const r = parseIntent('Find all Excel files');
    expect(r.criteria?.ext).toBe('xlsx');
  });

  it('Find all PNG images — explicit extension beats category', () => {
    const r = parseIntent('Find all PNG images');
    expect(r.criteria?.ext).toBe('png');
  });

  it('Find videos larger than 500 MB — combined type + size', () => {
    const r = parseIntent('Find videos larger than 500 MB');
    expect(r.kind).toBe('find_large_files');
    expect(r.criteria?.minSize).toBe(500 * MB);
    expect(r.criteria?.ext).toBe('mp4');
  });

  it('Find ZIP files on D: — extension plus drive scope', () => {
    const r = parseIntent('Find ZIP files on D:');
    expect(r.kind).toBe('search');
    expect(r.criteria?.ext).toBe('zip');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });
});

describe('parseIntent — safety behaviour', () => {
  it('does not invent delete paths', () => {
    const r = parseIntent('delete my files');
    expect(r.kind).toBe('delete');
    expect(r.criteria).toBeUndefined();
  });

  it('declares unsupported organize request instead of guessing', () => {
    const r = parseIntent('Organize these files.');
    expect(r.kind).toBe('unsupported');
  });

  it('returns clarify for empty input', () => {
    const r = parseIntent('   ');
    expect(r.kind).toBe('clarify');
  });

  it('requires a destination before moving', () => {
    const r = parseIntent('move these files', { selectedFiles: ['C:\\a.txt'] });
    expect(r.kind).toBe('clarify');
  });
});
