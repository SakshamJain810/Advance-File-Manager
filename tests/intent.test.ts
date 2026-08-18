import { describe, it, expect } from 'vitest';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseIntent, parseScope, mergeFollowUp, isThisPcRequest } from '../src/main/agent/intent';

const GB = 1024 ** 3;
const MB = 1024 ** 2;

describe('Phase 4 action routing', () => {
  it('routes "permanently delete this" to permanent_delete, not trash', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\a.txt'] };
    const i = parseIntent('permanently delete this file', ctx);
    expect(i.kind).toBe('permanent_delete');
  });

  it('routes "delete this file" to delete (Recycle Bin flow)', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\a.txt'] };
    const i = parseIntent('delete this file', ctx);
    expect(i.kind).toBe('delete');
  });

  it('routes "compress these files" to compress', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\a.txt'] };
    const i = parseIntent('compress these files', ctx);
    expect(i.kind).toBe('compress');
  });

  it('routes "zip these" to compress', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\a.txt'] };
    const i = parseIntent('zip these', ctx);
    expect(i.kind).toBe('compress');
  });

  it('does NOT route a "zip files" search to compress', () => {
    const i = parseIntent('find zip files in my pc');
    expect(i.kind).toBe('search');
    expect(i.scope?.type).toBe('this_pc');
    expect(i.criteria?.ext).toBe('zip');
  });

  it('routes "extract this archive" to extract with the selected zip', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\pack.zip'] };
    const i = parseIntent('extract this archive', ctx);
    expect(i.kind).toBe('extract');
    expect(i.targetPath).toBe('C:\\X\\pack.zip');
  });

  it('routes "unzip the selected file" to extract', () => {
    const ctx = { currentDir: 'C:\\X', selectedFiles: ['C:\\X\\pack.zip'] };
    const i = parseIntent('unzip the selected file', ctx);
    expect(i.kind).toBe('extract');
  });
});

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

  it('Open my Downloads.', () => {
    const r = parseIntent('Open my Downloads.');
    expect(r.kind).toBe('open_folder');
    expect(r.targetPath).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('Open Downloads. (no marker word)', () => {
    const r = parseIntent('Open Downloads.');
    expect(r.kind).toBe('open_folder');
    expect(r.targetPath).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('Open D:\\Projects.', () => {
    const r = parseIntent('Open D:\\Projects.');
    expect(r.kind).toBe('open_folder');
    expect(r.targetPath).toBe('D:\\Projects');
  });

  it('Open without a location asks for clarification.', () => {
    const r = parseIntent('Open something.');
    expect(r.kind).toBe('clarify');
  });

  it('Open the folder containing this file — parent of the selection.', () => {
    const r = parseIntent('open the folder containing this file', {
      selectedFiles: ['C:\\Users\\me\\Docs\\report.pdf']
    });
    expect(r.kind).toBe('open_folder');
    expect(r.targetPath).toBe('C:\\Users\\me\\Docs');
  });

  it('Open the folder containing this file without a selection asks for clarification.', () => {
    const r = parseIntent('open the folder containing this file');
    expect(r.kind).toBe('clarify');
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

describe('parseScope — SearchScope model', () => {
  it('maps "on my PC" / "all drives" to this_pc', () => {
    expect(parseScope('Find all PDFs on my PC').type).toBe('this_pc');
    expect(parseScope('Search my entire computer').type).toBe('this_pc');
    expect(parseScope('Find duplicate videos across all drives').type).toBe('this_pc');
  });

  it('maps a drive letter to specific_drive', () => {
    const s = parseScope('Find PDFs on D drive');
    expect(s.type).toBe('specific_drive');
    expect(s.rootDir).toBe('D:\\');
    const s2 = parseScope('Find ZIP files on C:');
    expect(s2.type).toBe('specific_drive');
    expect(s2.rootDir).toBe('C:\\');
  });

  it('maps home subfolders to specific_folder', () => {
    const s = parseScope('Find PDFs in Downloads');
    expect(s.type).toBe('specific_folder');
    expect(s.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('maps "Open Downloads" to the Downloads folder (navigation marker)', () => {
    const s = parseScope('Open Downloads');
    expect(s.type).toBe('specific_folder');
    expect(s.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('maps "here" / "this folder" to current_folder', () => {
    const s = parseScope('Find ZIP files here', { currentDir: 'C:\\work' });
    expect(s.type).toBe('current_folder');
    expect(s.rootDir).toBe('C:\\work');
  });

  it('prefers the narrower safe scope when ambiguous', () => {
    const s = parseScope('Find videos larger than 500 MB', { currentDir: 'C:\\work' });
    expect(s.type).toBe('current_folder');
    expect(s.rootDir).toBe('C:\\work');
  });

  it('exposes the scope on the parsed intent', () => {
    const r = parseIntent('Find all PDFs on my PC', { currentDir: 'C:\\work' });
    expect(r.scope?.type).toBe('this_pc');
    // Whole-PC scans have no fixed root — the search_pc tool enumerates drives.
    expect(r.criteria?.rootDir).toBeUndefined();
  });

  it('keeps a resolved root for drive-scoped searches', () => {
    const r = parseIntent('Find large videos on D drive');
    expect(r.kind).toBe('find_large_files');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });
});

describe('isThisPcRequest', () => {
  it('detects whole-PC phrasing', () => {
    expect(isThisPcRequest('Find all PDFs on my PC')).toBe(true);
    expect(isThisPcRequest('Search all drives')).toBe(true);
    expect(isThisPcRequest('Find PDFs here')).toBe(false);
  });

  it('detects the full whole-PC phrase list from the spec', () => {
    expect(isThisPcRequest('find zip files in my pc')).toBe(true);
    expect(isThisPcRequest('find zip files on my computer')).toBe(true);
    expect(isThisPcRequest('find videos everywhere')).toBe(true);
    expect(isThisPcRequest('search my entire computer')).toBe(true);
    expect(isThisPcRequest('search my whole computer')).toBe(true);
    expect(isThisPcRequest('find files across my drives')).toBe(true);
    expect(isThisPcRequest('find files across the entire system')).toBe(true);
    expect(isThisPcRequest('scan my whole system')).toBe(true);
    expect(isThisPcRequest('find zip files here')).toBe(false);
    expect(isThisPcRequest('find zip files in Downloads')).toBe(false);
  });

  it('never resolves "every drive" to a drive letter', () => {
    const s = parseScope('search every drive for PDFs');
    expect(s.type).toBe('this_pc');
  });
});

describe('parseScope — user-directed scope matrix (spec section 2)', () => {
  it('"find zip files in my pc" resolves to THIS_PC, never USER_HOME', () => {
    const r = parseIntent('find zip files in my pc');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.ext).toBe('zip');
    // Whole-PC scans must NOT carry a fixed home root — the *_pc tools
    // enumerate real drives at runtime.
    expect(r.criteria?.rootDir).toBeUndefined();
  });

  it('"find zip files on my computer" resolves to THIS_PC', () => {
    expect(parseIntent('find zip files on my computer').scope?.type).toBe('this_pc');
  });

  it('"search all drives for PDFs" resolves to THIS_PC', () => {
    const r = parseIntent('search all drives for PDFs');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('"find videos everywhere" resolves to THIS_PC', () => {
    const r = parseIntent('find videos everywhere');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.ext).toBe('mp4');
  });

  it('"find duplicates everywhere" resolves to THIS_PC duplicates scan', () => {
    const r = parseIntent('find duplicates everywhere');
    expect(r.kind).toBe('find_duplicates');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.rootDir).toBeUndefined();
  });

  it('"find the largest folders on my PC" resolves to THIS_PC', () => {
    const r = parseIntent('find the largest folders on my PC');
    expect(r.kind).toBe('find_largest_folders');
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.rootDir).toBeUndefined();
  });

  it('"find videos on D drive" resolves to SPECIFIC_DRIVE(D:)', () => {
    const r = parseIntent('find videos on D drive');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.scope?.rootDir).toBe('D:\\');
    expect(r.criteria?.ext).toBe('mp4');
  });

  it('"find large files on C drive" resolves to SPECIFIC_DRIVE(C:)', () => {
    const r = parseIntent('find large files on C drive');
    expect(r.kind).toBe('find_large_files');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('C:\\');
  });

  it('"find files in my Documents" resolves to SPECIFIC_FOLDER(Documents)', () => {
    const r = parseIntent('find files in my Documents');
    expect(r.scope?.type).toBe('specific_folder');
    expect(r.scope?.rootDir).toBe(path.join(os.homedir(), 'Documents'));
  });

  it('"find videos here" resolves to CURRENT_FOLDER', () => {
    const r = parseIntent('find videos here', { currentDir: 'D:\\Projects' });
    expect(r.scope?.type).toBe('current_folder');
    expect(r.scope?.rootDir).toBe('D:\\Projects');
    expect(r.criteria?.rootDir).toBe('D:\\Projects');
  });

  it('"find files in this folder" resolves to CURRENT_FOLDER', () => {
    const r = parseIntent('find files in this folder', { currentDir: 'D:\\Projects' });
    expect(r.scope?.type).toBe('current_folder');
    expect(r.scope?.rootDir).toBe('D:\\Projects');
  });

  it('"find duplicates in this folder" resolves to CURRENT_FOLDER duplicates scan', () => {
    const r = parseIntent('find duplicates in this folder', { currentDir: 'D:\\Projects' });
    expect(r.kind).toBe('find_duplicates');
    expect(r.scope?.type).toBe('current_folder');
    expect(r.criteria?.rootDir).toBe('D:\\Projects');
  });

  it('"find duplicates on D drive" resolves to SPECIFIC_DRIVE(D:)', () => {
    const r = parseIntent('find duplicates on D drive');
    expect(r.kind).toBe('find_duplicates');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });

  it('"find the largest folders on D drive" resolves to D:', () => {
    const r = parseIntent('find the largest folders on D drive');
    expect(r.kind).toBe('find_largest_folders');
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('D:\\');
  });

  it('"move these files to D drive" resolves destination D:', () => {
    const r = parseIntent('move these files to D drive', { selectedFiles: ['C:\\a.txt'] });
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe('D:\\');
  });

  it('"move these files to Downloads" resolves destination Downloads', () => {
    const r = parseIntent('move these files to Downloads', { selectedFiles: ['C:\\a.txt'] });
    expect(r.kind).toBe('move_files');
    expect(r.targetPath).toBe(path.join(os.homedir(), 'Downloads'));
  });
});

describe('parseScope — resolution priority (spec section 3)', () => {
  it('explicit path beats whole-PC language', () => {
    const s = parseScope('find files in D:\\Projects on my PC');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('D:\\Projects');
  });

  it('explicit drive beats whole-PC language', () => {
    const s = parseScope('find PDFs on D drive across my pc');
    expect(s.type).toBe('specific_drive');
    expect(s.rootDir).toBe('D:\\');
  });

  it('explicit folder beats whole-PC language', () => {
    const s = parseScope('find PDFs in Downloads everywhere');
    expect(s.type).toBe('specific_folder');
    expect(s.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
  });

  it('whole-PC language beats current folder', () => {
    const s = parseScope('find zip files in my pc', { currentDir: 'C:\\work' });
    expect(s.type).toBe('this_pc');
  });

  it('never falls back THIS_PC to USER_HOME', () => {
    const r = parseIntent('find zip files in my pc', { currentDir: 'C:\\work' });
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.rootDir).toBeUndefined();
  });
});

describe('parseScope — OneDrive-backed folder paths (search/path traversal regression)', () => {
  // Regression: a full path under <user>\OneDrive\... must be accepted as a
  // custom_path search root. No hardcoded username or "OneDrive" literal is
  // required by the parser — any absolute Windows path behaves identically.

  it('accepts a nested OneDrive path as the search root', () => {
    const s = parseScope('find backups in C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
  });

  it('does not absorb a query clause into the path ("search <PATH> for txt files")', () => {
    const s = parseScope('search C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE for txt files');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
  });

  it('resolves the intent with both path root and query criteria', () => {
    const r = parseIntent('search C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE for txt files');
    expect(r.kind).toBe('search');
    expect(r.scope?.type).toBe('custom_path');
    expect(r.scope?.rootDir).toBe('C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
    expect(r.criteria?.rootDir).toBe('C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
    expect(r.criteria?.ext).toBe('txt');
  });

  it('accepts an organization OneDrive root ("OneDrive - Org")', () => {
    const s = parseScope('find files in C:\\Users\\alex\\OneDrive - Acme\\Projects');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('C:\\Users\\alex\\OneDrive - Acme\\Projects');
  });

  it('accepts paths with spaces', () => {
    const s = parseScope('find files in D:\\My Backups\\OneDrive Files\\Project X');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('D:\\My Backups\\OneDrive Files\\Project X');
  });

  it('normalizes forward-slash paths to backslash form', () => {
    const s = parseScope('find files in C:/Users/alex/OneDrive/Documents/GOOGLE');
    expect(s.type).toBe('custom_path');
    expect(s.rootDir).toBe('C:\\Users\\alex\\OneDrive\\Documents\\GOOGLE');
  });

  it('does not mistake a bare folder name for a full path', () => {
    const s = parseScope('find files in Documents');
    expect(s.type).toBe('specific_folder');
  });
});

describe('mergeFollowUp — conversational refinements', () => {
  it('merges a drive refinement into the previous request', () => {
    const merged = mergeFollowUp('Find large PDFs', 'Only on D drive');
    expect(merged).toBe('Find large PDFs Only on D drive');
    const r = parseIntent(merged);
    expect(r.criteria?.rootDir).toBe('D:\\');
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('merges a size refinement', () => {
    const merged = mergeFollowUp('Find large PDFs', 'Only above 500 MB');
    const r = parseIntent(merged);
    expect(r.criteria?.minSize).toBe(500 * MB);
  });

  it('lets a follow-up drive scope override a previous whole-PC scope', () => {
    const merged = mergeFollowUp('Find videos larger than 500 MB on my PC', 'Only on D drive');
    expect(merged).not.toMatch(/on my PC/i);
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('D:\\');
    // Previous filters are preserved alongside the narrower scope.
    expect(r.criteria?.ext).toBe('mp4');
    expect(r.criteria?.minSize).toBe(500 * MB);
  });

  it('lets a follow-up folder scope override a previous whole-PC scope', () => {
    const merged = mergeFollowUp('Find all PDFs on my PC', 'Only in Downloads');
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('specific_folder');
    expect(r.scope?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('keeps the previous scope when the follow-up has no scope of its own', () => {
    const merged = mergeFollowUp('Find PDFs in Downloads', 'Only above 500 MB');
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('specific_folder');
    expect(r.scope?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
    expect(r.criteria?.minSize).toBe(500 * MB);
  });

  it('handles the spec follow-up phrasing "Only on D."', () => {
    const merged = mergeFollowUp('Find large PDFs on my PC', 'Only on D.');
    expect(merged).not.toMatch(/on my PC/i);
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('specific_drive');
    expect(r.criteria?.rootDir).toBe('D:\\');
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('runs the full spec follow-up conversation (LIVE TEST 4)', () => {
    // 1. "Find PDF files on D drive." → scope D:, ext pdf
    const r1 = parseIntent('Find PDF files on D drive');
    expect(r1.scope?.type).toBe('specific_drive');
    expect(r1.criteria?.rootDir).toBe('D:\\');
    expect(r1.criteria?.ext).toBe('pdf');

    // 2. "Now only files larger than 500 MB." → scope stays D:, filter added
    const merged2 = mergeFollowUp('Find PDF files on D drive', 'Now only files larger than 500 MB');
    const r2 = parseIntent(merged2);
    expect(r2.scope?.type).toBe('specific_drive');
    expect(r2.criteria?.rootDir).toBe('D:\\');
    expect(r2.criteria?.ext).toBe('pdf');
    expect(r2.criteria?.minSize).toBe(500 * MB);

    // 3. "Only in Downloads." → explicit new scope overrides, filters remain
    const merged3 = mergeFollowUp('Find PDF files on D drive', 'Only in Downloads');
    const r3 = parseIntent(merged3);
    expect(r3.scope?.type).toBe('specific_folder');
    expect(r3.scope?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
    expect(r3.criteria?.ext).toBe('pdf');

    // 4. "Now search my whole PC." → explicit whole-PC overrides previous scope
    const merged4 = mergeFollowUp('Find PDF files on D drive', 'Now search my whole PC');
    const r4 = parseIntent(merged4);
    expect(r4.scope?.type).toBe('this_pc');
    expect(r4.criteria?.ext).toBe('pdf');
    expect(r4.criteria?.rootDir).toBeUndefined();
  });

  it('keeps previous filters when the follow-up changes scope to everywhere', () => {
    const merged = mergeFollowUp('Find large PDFs on D drive', 'Now everywhere');
    expect(merged).not.toMatch(/D drive/i);
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('this_pc');
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('handles a follow-up with "in my Downloads"', () => {
    const merged = mergeFollowUp('Find all PDFs on my PC', 'Only in my Downloads');
    const r = parseIntent(merged);
    expect(r.scope?.type).toBe('specific_folder');
    expect(r.scope?.rootDir).toBe(path.join(os.homedir(), 'Downloads'));
    expect(r.criteria?.ext).toBe('pdf');
  });

  it('returns the current text untouched when not a refinement', () => {
    expect(mergeFollowUp('Find PDFs', 'Find all documents')).toBe('Find all documents');
    expect(mergeFollowUp(undefined, 'Find videos')).toBe('Find videos');
  });
});

describe('parseIntent — safety behaviour', () => {
  it('does not invent delete paths', () => {
    const r = parseIntent('delete my files');
    expect(r.kind).toBe('delete');
    expect(r.criteria).toBeUndefined();
  });

  it('routes organize requests to the organize workflow (proposal, no guessing)', () => {
    const r = parseIntent('Organize these files.', { currentDir: 'C:\\work' });
    expect(r.kind).toBe('organize');
    expect(r.scope?.type).toBe('current_folder');
    // An organize spanning THIS_PC is refused — a folder must be named.
    const pc = parseIntent('Organize my whole PC');
    expect(pc.kind).toBe('organize');
    expect(pc.scope?.type).toBe('this_pc');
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
