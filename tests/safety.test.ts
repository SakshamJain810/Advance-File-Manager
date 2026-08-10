import { describe, it, expect } from 'vitest';
import { needsConfirmation, aggregateRisk, riskDescription, riskForTool } from '../src/main/agent/safety';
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
    for (const level of ['read', 'low', 'medium', 'high', 'destructive'] as const) {
      expect(riskDescription(level).length).toBeGreaterThan(0);
    }
  });
});
