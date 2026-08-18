import { describe, it, expect } from 'vitest';
import { parseIntent } from '../src/main/agent/intent';
import type { AgentContext } from '../src/shared/agentTypes';

// ---------------------------------------------------------------------------
// Phase 19 — personal file memory agent commands. Memory NEVER overrides an
// explicit path, an explicit scope, or the whole-PC directive. Ambiguity is
// reported, never guessed (main-process rule, verified in fileMemory tests).
// ---------------------------------------------------------------------------

function ctx(extra: Partial<AgentContext> = {}): AgentContext {
  return { currentDir: 'D:\\Projects', ...extra };
}

describe('Phase 19 — memory agent commands', () => {
  it('parses "remember this folder as Projects" with the real current folder', () => {
    const i = parseIntent('remember this folder as Projects', ctx({ currentDir: 'D:\\Projects' }));
    expect(i.kind).toBe('memory_add');
    expect(i.memoryLabel).toBe('Projects');
    expect(i.targetPath).toBe('D:\\Projects');
  });

  it('parses "remember this file as Resume" with the real selected file', () => {
    const i = parseIntent('remember this file as Resume', ctx({ selectedFiles: ['C:\\Users\\me\\resume.pdf'] }));
    expect(i.kind).toBe('memory_add');
    expect(i.memoryLabel).toBe('Resume');
    expect(i.targetPath).toBe('C:\\Users\\me\\resume.pdf');
  });

  it('parses "remember this as X" without a selection — saved without a path, never invented', () => {
    const i = parseIntent('remember this as Important', {});
    expect(i.kind).toBe('memory_add');
    expect(i.memoryLabel).toBe('Important');
    expect(i.targetPath).toBeUndefined();
    expect(i.explanation).toMatch(/without a path/i);
  });

  it('parses "show my remembered files" as a memory list', () => {
    expect(parseIntent('show my remembered files', ctx()).kind).toBe('memory_list');
    expect(parseIntent('list my memories', ctx()).kind).toBe('memory_list');
  });

  it('parses "forget my resume" as a memory removal (never a filesystem delete)', () => {
    const i = parseIntent('forget my resume', ctx());
    expect(i.kind).toBe('memory_remove');
    expect(i.memoryLabel).toBe('resume');
  });

  it('memory commands never hijack filesystem operations', () => {
    // "delete the old installers" is a compound find-then-act (search, then
    // propose trash behind confirmation) — a filesystem op, never memory.
    const del = parseIntent('delete the old installers', ctx());
    expect(del.kind).toBe('find_and_act');
    expect(del.kind).not.toBe('memory_remove');
    expect(parseIntent('find my resume on disk', ctx()).kind).not.toBe('memory_list');
  });
});

describe('Phase 19 — explicit scope/path always beats memory', () => {
  it('an explicit full path wins over any remembered context', () => {
    const i = parseIntent('Open D:\\Projects\\report.pdf', ctx({ currentDir: 'C:\\Users\\someone' }));
    // Memory would never override: the explicit path is parsed directly.
    expect(i.targetPath ?? i.criteria?.rootDir ?? '').toMatch(/D:\\Projects/);
  });

  it('"Search only in Downloads" keeps an explicit folder scope', () => {
    const i = parseIntent('Search only in Downloads for pdfs', ctx({ currentDir: 'D:\\Projects' }));
    expect(i.kind).toBe('search');
    const scope = i.scope;
    expect(scope?.type).toBe('specific_folder');
    expect(scope?.rootDir).toContain('Downloads');
  });

  it('"Search my whole PC" keeps the whole-PC scope', () => {
    const i = parseIntent('Search my whole PC for pdfs', ctx({ currentDir: 'D:\\Projects' }));
    expect(i.scope?.type).toBe('this_pc');
  });

  it('"on D drive" resolves to the specific drive, not memory', () => {
    const i = parseIntent('find videos on D drive', ctx({ currentDir: 'C:\\Users\\me' }));
    expect(i.scope?.type).toBe('specific_drive');
    expect(i.scope?.rootDir).toBe('D:\\');
  });
});
