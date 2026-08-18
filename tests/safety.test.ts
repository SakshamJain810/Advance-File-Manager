import { describe, it, expect } from 'vitest';
import {
  needsConfirmation,
  aggregateRisk,
  riskDescription,
  riskForTool,
  isProtectedSystemPath,
  isDriveRoot,
  firstProtectedPath,
  classifyOperationRisk
} from '../src/main/agent/safety';
import { createDefaultRegistry } from '../src/main/agent/toolRegistry';

const registry = createDefaultRegistry();

function def(name: Parameters<typeof registry.get>[0]): ReturnType<typeof registry.get> {
  const d = registry.get(name);
  if (!d) throw new Error(`Missing tool ${name}`);
  return d;
}

describe('needsConfirmation', () => {
  it('always requires confirmation for delete (destructive)', () => {
    const d = def('delete');
    expect(needsConfirmation(d, 1).required).toBe(true);
    expect(needsConfirmation(d, 0).required).toBe(true);
  });

  it('requires confirmation for bulk move above threshold (3)', () => {
    const d = def('move');
    expect(needsConfirmation(d, 1).required).toBe(false);
    expect(needsConfirmation(d, 3).required).toBe(false);
    expect(needsConfirmation(d, 4).required).toBe(true);
  });

  it('requires confirmation for bulk copy/rename/duplicate above threshold (10)', () => {
    for (const name of ['copy', 'rename', 'duplicate'] as const) {
      const d = def(name);
      expect(needsConfirmation(d, 10).required).toBe(false);
      expect(needsConfirmation(d, 11).required).toBe(true);
    }
  });

  it('never requires confirmation for read tools', () => {
    for (const name of ['list_directory', 'search_files', 'find_duplicates', 'get_folder_stats', 'list_drives'] as const) {
      expect(needsConfirmation(def(name), 100).required).toBe(false);
    }
  });

  it('auto-executes low-risk create without confirmation', () => {
    expect(needsConfirmation(def('create_folder'), 1).required).toBe(false);
  });

  it('returns a human-readable reason when required', () => {
    const d = needsConfirmation(def('delete'), 3);
    expect(d.required).toBe(true);
    expect(d.reason).toBeTruthy();
    expect(d.reason).toMatch(/destructive/i);
  });
});

describe('risk aggregation', () => {
  it('aggregates to the worst risk level present', () => {
    expect(aggregateRisk([def('list_directory'), def('search_files')])).toBe('read');
    expect(aggregateRisk([def('list_directory'), def('create_folder')])).toBe('low');
    expect(aggregateRisk([def('copy'), def('delete')])).toBe('destructive');
  });
});

describe('risk metadata', () => {
  it('classifies each tool consistently', () => {
    expect(riskForTool(def('delete'))).toBe('destructive');
    expect(riskForTool(def('move'))).toBe('high');
    expect(riskForTool(def('preview_file'))).toBe('read');
    expect(riskForTool(def('create_folder'))).toBe('low');
  });

  it('provides human-readable descriptions for every level', () => {
    for (const level of ['read', 'low', 'medium', 'high', 'critical', 'destructive', 'blocked'] as const) {
      expect(riskDescription(level).length).toBeGreaterThan(0);
    }
  });
});

describe('protected system paths', () => {
  it('treats drive roots as protected', () => {
    expect(isDriveRoot('C:')).toBe(true);
    expect(isDriveRoot('C:\\')).toBe(true);
    expect(isDriveRoot('D:\\')).toBe(true);
    expect(isDriveRoot('C:\\Users')).toBe(false);
  });

  it('blocks Windows and program directories', () => {
    expect(isProtectedSystemPath('C:\\')).toBe(true);
    expect(isProtectedSystemPath('C:\\Windows')).toBe(true);
    expect(isProtectedSystemPath('C:\\Windows\\System32')).toBe(true);
    expect(isProtectedSystemPath('C:\\Program Files')).toBe(true);
    expect(isProtectedSystemPath('C:\\Program Files (x86)\\App')).toBe(true);
    expect(isProtectedSystemPath('C:\\$Recycle.Bin')).toBe(true);
  });

  it('does not block user files or folders', () => {
    expect(isProtectedSystemPath('C:\\Users\\me\\Documents\\a.txt')).toBe(false);
    expect(isProtectedSystemPath('D:\\Projects')).toBe(false);
    expect(isProtectedSystemPath('C:\\MyFolder\\Windows-notes.txt')).toBe(false);
  });

  it('returns the first protected path in a list', () => {
    expect(firstProtectedPath(['C:\\Users\\a.txt', 'C:\\Windows\\win.ini'])).toBe('C:\\Windows\\win.ini');
    expect(firstProtectedPath(['C:\\Users\\a.txt'])).toBeNull();
  });
});

describe('operation risk classifier', () => {
  it('classifies read/search/open as low', () => {
    expect(classifyOperationRisk('open', 1)).toBe('low');
    expect(classifyOperationRisk('search', 100)).toBe('low');
    expect(classifyOperationRisk('analyze', 100)).toBe('low');
  });

  it('classifies copy/duplicate as low', () => {
    expect(classifyOperationRisk('copy', 1)).toBe('low');
    expect(classifyOperationRisk('duplicate', 5)).toBe('low');
  });

  it('classifies rename/compress as medium', () => {
    expect(classifyOperationRisk('rename', 1)).toBe('medium');
    expect(classifyOperationRisk('compress', 1)).toBe('medium');
  });

  it('classifies move as medium for small counts', () => {
    expect(classifyOperationRisk('move', 1)).toBe('medium');
    expect(classifyOperationRisk('move', 4)).toBe('critical');
  });

  it('classifies delete one as high and bulk delete as critical', () => {
    expect(classifyOperationRisk('delete', 1)).toBe('high');
    expect(classifyOperationRisk('delete', 21)).toBe('critical');
  });
});
