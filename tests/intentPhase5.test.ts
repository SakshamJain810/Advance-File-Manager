import { describe, it, expect } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import { mergeFollowUp, parseIntent, resolveResultSet } from '../src/main/agent/intent';
import type { AgentContext } from '../src/shared/agentTypes';
import type { FileEntry } from '../src/shared/types';

const MB = 1024 ** 2;

function entry(p: string, size = 10): FileEntry {
  return { name: p.split(/[\\/]+/).pop() ?? p, path: p, kind: 'file', size, modified: Date.now() };
}

const PREV: FileEntry[] = [entry('C:\\data\\a.pdf', 100), entry('C:\\data\\b.pdf', 500), entry('C:\\data\\c.pdf', 250)];

function ctx(extra: Partial<AgentContext> = {}): AgentContext {
  return { previousResults: PREV, ...extra };
}

describe('resolveResultSet — operate on previous results (spec §8)', () => {
  it('resolves "those" to the previous result set', () => {
    const set = resolveResultSet('Move those to D:\\Archive', ctx());
    expect(set?.map((e) => e.path)).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('resolves "the largest one" to the biggest result by real size', () => {
    const set = resolveResultSet('Move the largest one to D:\\Archive', ctx());
    expect(set).toHaveLength(1);
    expect(set![0].path).toBe('C:\\data\\b.pdf');
  });

  it('resolves "the first two" / "the first five" to a prefix', () => {
    expect(resolveResultSet('Compress the first two', ctx())?.map((e) => e.path)).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf']);
    expect(resolveResultSet('Zip the first five', ctx())?.map((e) => e.path)).toHaveLength(3);
  });

  it('resolves bare "it" only next to an action verb', () => {
    expect(resolveResultSet('Open it', ctx())).toHaveLength(3);
    expect(resolveResultSet('The report is here', ctx())).toBeNull();
  });

  it('returns null when no result set is available (never guesses)', () => {
    expect(resolveResultSet('Move those to D:\\Archive', {})).toBeNull();
    expect(resolveResultSet('Delete them', {})).toBeNull();
  });

  it('falls back to the current selection when no previous results exist', () => {
    const set = resolveResultSet('Move these to D:\\Archive', { selectedFiles: ['C:\\x\\1.txt', 'C:\\x\\2.txt'] });
    expect(set?.map((e) => e.path)).toEqual(['C:\\x\\1.txt', 'C:\\x\\2.txt']);
  });
});

describe('find_and_act — compound requests (spec §9, §26)', () => {
  it('"Find all ZIP files larger than 500 MB and move them to D:\\Archive."', () => {
    const r = parseIntent('Find all ZIP files larger than 500 MB and move them to D:\\Archive.', {
      currentDir: 'C:\\work'
    });
    expect(r.kind).toBe('find_and_act');
    expect(r.action?.type).toBe('move');
    expect(r.action?.destination).toBe('D:\\Archive');
    expect(r.criteria?.ext).toBe('zip');
    expect(r.criteria?.minSize).toBe(500 * MB);
    expect(r.scope?.type).toBe('current_folder');
    expect(r.criteria?.rootDir).toBe('C:\\work');
  });

  it('keeps THIS_PC scope in a compound request', () => {
    const r = parseIntent('Find all ZIP files on my PC larger than 500 MB and move them to D:\\Archive.');
    expect(r.kind).toBe('find_and_act');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.ext).toBe('zip');
    expect(r.criteria?.minSize).toBe(500 * MB);
    expect(r.criteria?.rootDir).toBeUndefined();
  });

  it('"Delete the old installers." → criteria search + Recycle-Bin action', () => {
    const r = parseIntent('Delete the old installers.', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('find_and_act');
    expect(r.action?.type).toBe('trash');
    expect(r.criteria?.ext).toBe('exe');
    expect(r.criteria?.maxModified).toBeDefined();
    expect(r.criteria?.rootDir).toBe('C:\\work');
  });

  it('"Delete the old installers on D drive" resolves the drive scope, not the destination', () => {
    const r = parseIntent('Delete the old installers on D drive');
    expect(r.kind).toBe('find_and_act');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.scope?.rootDir).toBe('D:\\');
    expect(r.criteria?.ext).toBe('exe');
  });

  it('"Move old installers to D:\\Archive" — scope is NOT the destination path', () => {
    const r = parseIntent('Move old installers to D:\\Archive', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('find_and_act');
    expect(r.action?.type).toBe('move');
    expect(r.action?.destination).toBe('D:\\Archive');
    expect(r.scope?.type).toBe('current_folder');
    expect(r.criteria?.rootDir).toBe('C:\\work');
  });

  it('"Compress the videos" → compress action with video criteria', () => {
    const r = parseIntent('Compress the videos', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('find_and_act');
    expect(r.action?.type).toBe('compress');
    expect(r.criteria?.ext).toBe('mp4');
  });

  it('"Delete them permanently" stays a plain permanent_delete (no criteria)', () => {
    const r = parseIntent('Delete them permanently', ctx());
    expect(r.kind).toBe('permanent_delete');
    expect(r.targetPaths).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('"delete this file" with a selection is NOT a criteria search', () => {
    const r = parseIntent('delete this file', { selectedFiles: ['C:\\x\\1.txt'] });
    expect(r.kind).toBe('delete');
    expect(r.targetPaths).toEqual(['C:\\x\\1.txt']);
  });

  it('"move these files to D:\\Projects" stays a plain selection move', () => {
    const r = parseIntent('Move these files to D:\\Projects.', {
      selectedFiles: ['C:\\a.txt', 'C:\\b.txt']
    });
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe('D:\\Projects');
  });
});

describe('operate on previous results (spec §8 follow-ups)', () => {
  it('"Move those to D:\\Archive." uses the previous result set as sources', () => {
    const r = parseIntent('Move those to D:\\Archive.', ctx());
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe('D:\\Archive');
    expect(r.targetPaths).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('"Move the largest one to D:\\Archive." moves only the biggest', () => {
    const r = parseIntent('Move the largest one to D:\\Archive.', ctx());
    expect(r.kind).toBe('move_files');
    expect(r.targetPaths).toEqual(['C:\\data\\b.pdf']);
  });

  it('"Compress the first five." compresses a prefix of the results', () => {
    const r = parseIntent('Compress the first five', ctx());
    expect(r.kind).toBe('compress');
    expect(r.targetPaths).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('"Delete the selected ones." trashes the previous results', () => {
    const r = parseIntent('Delete the selected ones', ctx());
    expect(r.kind).toBe('delete');
    expect(r.targetPaths).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('"Actually put them in D:\\Archive." updates the destination as a follow-up', () => {
    const merged = mergeFollowUp('Find PDF files on D drive', 'Actually put them in D:\\Archive');
    expect(merged).not.toMatch(/D drive/);
    const r = parseIntent(merged, ctx());
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe('D:\\Archive');
    expect(r.targetPaths).toEqual(['C:\\data\\a.pdf', 'C:\\data\\b.pdf', 'C:\\data\\c.pdf']);
  });

  it('"Open it." opens the previous result', () => {
    const r = parseIntent('Open it.', ctx());
    expect(r.kind).toBe('open_file');
    expect(r.targetPath).toBe('C:\\data\\b.pdf');
  });

  it('"Show me where they are." opens the folder containing the results', () => {
    const r = parseIntent('Show me where they are', ctx());
    expect(r.kind).toBe('open_location');
    expect(r.targetPath).toBe('C:\\data');
  });

  it('"Where is report.pdf?" is a search for that file, not a location question', () => {
    const r = parseIntent('Where is report.pdf?', ctx());
    expect(r.kind).toBe('search');
    expect(r.criteria?.ext).toBe('pdf');
    expect(r.criteria?.query).toBe('report.pdf');
  });
});

describe('organize / restore intents', () => {
  it('"Organize my Downloads." resolves the Downloads folder', () => {
    const r = parseIntent('Organize my Downloads.');
    expect(r.kind).toBe('organize');
    expect(r.scope?.type).toBe('specific_folder');
    expect(r.scope?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('"Restore report.pdf" targets that Recycle Bin item', () => {
    const r = parseIntent('Restore report.pdf');
    expect(r.kind).toBe('restore');
    expect(r.targetName).toBe('report.pdf');
  });

  it('"Restore the file I deleted" asks which file (never guesses)', () => {
    const r = parseIntent('Restore the file I deleted');
    expect(r.kind).toBe('clarify');
  });
});
