import { describe, it, expect } from 'vitest';
import { buildResultCollection } from '../src/renderer/agent/resultBuilder';
import type { AgentPlanStep, AgentRequest, AgentResponse, ToolResult } from '../src/shared/agentTypes';
import type { FileEntry } from '../src/shared/types';

// ---------------------------------------------------------------------------
// Agent Search Results builder tests.
//
// The builder must turn real ToolResults into typed, session-oriented result
// collections of *references* — never inventing counts, sizes or paths.
// ---------------------------------------------------------------------------

function fileEntry(name: string, path: string, size = 100, modified = 1700000000000): FileEntry {
  return { name, path, kind: 'file', size, modified };
}

function dirEntry(name: string, path: string, size = 0, modified = 1700000000000): FileEntry {
  return { name, path, kind: 'directory', size, modified };
}

function step(
  tool: AgentPlanStep['tool'],
  label: string,
  data: unknown,
  durationMs = 5
): AgentPlanStep {
  const result: ToolResult = { tool, ok: true, data, durationMs };
  return {
    id: 's1',
    label,
    description: label,
    tool,
    args: { rootDir: 'C:\\Test' },
    risk: 'read',
    requiresConfirmation: false,
    affectedPaths: [],
    status: 'completed',
    result
  };
}

function responseWith(steps: AgentPlanStep[]): AgentResponse {
  return {
    requestId: 'req-test',
    status: 'completed',
    message: 'Found items.',
    plan: { id: 'p1', summary: 'Summary', explanation: 'Explanation', confidence: 'high', steps, requiresConfirmation: false, riskLevel: 'read' },
    results: steps.map((s) => s.result as ToolResult)
  };
}

const request: AgentRequest = { id: 'req-test', text: 'Find all ZIP files', context: { currentDir: 'C:\\Test' } };

describe('buildResultCollection', () => {
  it('returns null for responses without a plan', () => {
    const res: AgentResponse = { requestId: 'r', status: 'completed', message: 'No plan.' };
    expect(buildResultCollection(res, request)).toBeNull();
  });

  it('returns null when no step produced a usable result', () => {
    const failedStep: AgentPlanStep = {
      id: 's1',
      label: 'Delete',
      description: 'Delete',
      tool: 'delete',
      args: {},
      risk: 'destructive',
      requiresConfirmation: true,
      affectedPaths: [],
      status: 'denied',
      result: { tool: 'delete', ok: false, error: 'Denied.', durationMs: 1 }
    };
    expect(buildResultCollection(responseWith([failedStep]), request)).toBeNull();
  });

  it('builds a file result collection from search_by_extension matches', () => {
    const zip1 = fileEntry('a.zip', 'C:\\Test\\a.zip', 1024);
    const zip2 = fileEntry('b.zip', 'C:\\Test\\b.zip', 2048);
    const col = buildResultCollection(
      responseWith([step('search_by_extension', 'Search for .zip files', { matches: [zip1, zip2], rootDir: 'C:\\Test' }, 12)]),
      request
    );
    expect(col).not.toBeNull();
    expect(col!.resultType).toBe('files');
    expect(col!.entries).toHaveLength(2);
    expect(col!.count).toBe(2);
    expect(col!.totalSize).toBe(3072);
    expect(col!.durationMs).toBe(12);
    expect(col!.query).toBe('Find all ZIP files');
    expect(col!.scope).toBe('C:\\Test');
    // Entries are references — identical paths to the originals.
    expect(col!.entries[0].path).toBe('C:\\Test\\a.zip');
  });

  it('builds a This-PC collection from search_pc with drives searched', () => {
    const a = fileEntry('a.pdf', 'C:\\a.pdf', 100);
    const b = fileEntry('b.pdf', 'D:\\b.pdf', 200);
    const col = buildResultCollection(
      responseWith([
        step('search_pc', 'Search all drives', { matches: [a, b], drivesSearched: ['C:', 'D:'], skippedDrives: [], totalFound: 2 }, 40)
      ]),
      request
    );
    expect(col).not.toBeNull();
    expect(col!.scopeType).toBe('this_pc');
    expect(col!.scope).toBe('This PC');
    expect(col!.searchedDrives).toEqual(['C:', 'D:']);
    expect(col!.entries).toHaveLength(2);
  });

  it('reports skipped drives on whole-PC scans', () => {
    const col = buildResultCollection(
      responseWith([
        step('search_pc', 'Search all drives', { matches: [], drivesSearched: ['C:'], skippedDrives: ['E:'], totalFound: 0 })
      ]),
      request
    );
    expect(col!.scope).toBe('This PC');
    expect(col!.searchedDrives).toEqual(['C:']);
    expect(col!.skippedDrives).toEqual(['E:']);
  });

  it('builds a duplicates collection from find_duplicates_pc', () => {
    const g1Files = [fileEntry('a.zip', 'C:\\a.zip', 100), fileEntry('a-copy.zip', 'D:\\a-copy.zip', 100)];
    const col = buildResultCollection(
      responseWith([
        step('find_duplicates_pc', 'Scan all drives for duplicates', { groups: [{ size: 100, hash: 'abc', files: g1Files, totalSize: 200 }], drivesSearched: ['C:', 'D:'], skippedDrives: [] })
      ]),
      request
    );
    expect(col!.resultType).toBe('duplicates');
    expect(col!.duplicateGroups).toHaveLength(1);
    expect(col!.scope).toBe('This PC');
    expect(col!.searchedDrives).toEqual(['C:', 'D:']);
  });

  it('builds a folder result collection from find_empty_folders', () => {
    const empty1 = dirEntry('empty1', 'C:\\Test\\empty1');
    const col = buildResultCollection(
      responseWith([step('find_empty_folders', 'Find empty folders', { folders: [empty1], rootDir: 'C:\\Test' })]),
      request
    );
    expect(col!.resultType).toBe('folders');
    expect(col!.entries).toHaveLength(1);
    expect(col!.entries[0].kind).toBe('directory');
  });

  it('marks mixed results when both files and folders are returned', () => {
    const f = fileEntry('x.txt', 'C:\\Test\\x.txt');
    const d = dirEntry('sub', 'C:\\Test\\sub');
    const col = buildResultCollection(
      responseWith([step('search_files', 'Search files', { matches: [f, d], rootDir: 'C:\\Test' })]),
      request
    );
    expect(col!.resultType).toBe('mixed');
  });

  it('builds a duplicates collection grouped by hash with real totals', () => {
    const g1Files = [fileEntry('a.zip', 'C:\\Test\\a.zip', 100), fileEntry('a-copy.zip', 'C:\\Test\\a-copy.zip', 100)];
    const col = buildResultCollection(
      responseWith([
        step('find_duplicates', 'Find duplicates', { groups: [{ size: 100, hash: 'abc123', files: g1Files, totalSize: 200 }], rootDir: 'C:\\Test' })
      ]),
      request
    );
    expect(col!.resultType).toBe('duplicates');
    expect(col!.duplicateGroups).toHaveLength(1);
    expect(col!.duplicateGroups![0].files).toHaveLength(2);
    expect(col!.entries).toHaveLength(2);
    expect(col!.totalSize).toBe(200);
  });

  it('builds an analytical collection from get_folder_stats', () => {
    const col = buildResultCollection(
      responseWith([
        step('get_folder_stats', 'Folder stats', { path: 'C:\\Test', totalSize: 5000, fileCount: 42, dirCount: 3, truncated: false })
      ]),
      request
    );
    expect(col!.resultType).toBe('analytical');
    expect(col!.analytical).toBeDefined();
    const labels = col!.analytical!.map((r) => r.label);
    expect(labels).toContain('Total size');
    expect(labels).toContain('Files');
  });

  it('keeps a presentable collection when a search ran but matched zero items', () => {
    const col = buildResultCollection(
      responseWith([step('search_by_extension', 'Search for .nope files', { matches: [], rootDir: 'C:\\Test' })]),
      request
    );
    expect(col).not.toBeNull();
    expect(col!.entries).toHaveLength(0);
    expect(col!.count).toBe(0);
  });

  it('aggregates multiple producing steps into one collection', () => {
    const col = buildResultCollection(
      responseWith([
        step('search_by_extension', 'Search ZIP', { matches: [fileEntry('a.zip', 'C:\\Test\\a.zip', 100)] }),
        step('search_by_size', 'Search large', { matches: [fileEntry('big.bin', 'C:\\Test\\big.bin', 5000)] })
      ]),
      request
    );
    expect(col!.entries).toHaveLength(2);
    expect(col!.totalSize).toBe(5100);
  });

  it('uses the real scope from tool args over the request context', () => {
    const col = buildResultCollection(
      responseWith([step('search_by_extension', 'Search', { matches: [fileEntry('a.zip', 'D:\\Backup\\a.zip')] })]),
      { ...request, text: 'Find ZIP on D:', context: { currentDir: 'C:\\Test' } }
    );
    expect(col!.scope).toBe('C:\\Test');
  });
});
