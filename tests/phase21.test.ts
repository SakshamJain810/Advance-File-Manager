import { describe, it, expect, vi } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseIntent } from '../src/main/agent/intent';
import { LocalHeuristicProvider } from '../src/main/agent/llmProvider';
import { createDefaultRegistry, createDefaultDeps } from '../src/main/agent/toolRegistry';
import type { ToolDeps } from '../src/main/agent/toolRegistry';

// ---------------------------------------------------------------------------
// Phase 21 — AI Operating Workspace integration tests: storage-analysis
// intents, automation draft (approval before schedule), and honest scope
// resolution. No fabricated numbers; automation is never created silently.
// ---------------------------------------------------------------------------

describe('Phase 21 — "why is X full" / "what is taking space" intents', () => {
  it('routes "Why is C drive full?" to real disk usage analysis', () => {
    const i = parseIntent('Why is C drive full?');
    expect(i.kind).toBe('disk_usage');
    expect(i.scope?.type).toBe('specific_drive');
    expect(i.scope?.rootDir).toBe('C:\\');
  });

  it('routes "Show me what is taking space on D" to folder stats on D', () => {
    const i = parseIntent('Show me what is taking space on D');
    expect(i.kind).toBe('folder_stats');
    expect(i.scope?.type).toBe('specific_drive');
    expect(i.criteria?.rootDir).toBe('D:\\');
  });

  it('routes "What is using space in Downloads" to folder stats on Downloads', () => {
    const i = parseIntent('What is using space in Downloads');
    expect(i.kind).toBe('folder_stats');
    expect(i.scope?.type).toBe('specific_folder');
    expect(i.criteria?.rootDir).toContain('Downloads');
  });

  it('never fabricates a drive scope for a generic query', () => {
    const i = parseIntent('How much space is free?');
    expect(i.kind).toBe('disk_usage');
  });
});

describe('Phase 21 — "Every Sunday analyze Downloads" automation draft', () => {
  it('parses the weekday and folder into a schedule_automation intent', () => {
    const i = parseIntent('Every Sunday analyze Downloads');
    expect(i.kind).toBe('schedule_automation');
    expect(i.targetName).toBe('sunday');
    expect(i.targetPath).toContain('Downloads');
    expect(i.explanation).toMatch(/approval/);
  });

  it('parses other weekdays (every Monday clean Documents)', () => {
    const i = parseIntent('every Monday clean my Documents');
    expect(i.kind).toBe('schedule_automation');
    expect(i.targetName).toBe('monday');
    expect(i.targetPath).toContain('Documents');
  });

  it('builds a confirmation-gated create_automation plan step (draft, never silent)', async () => {
    const registry = createDefaultRegistry();
    const provider = new LocalHeuristicProvider(registry);
    const plan = await provider.plan(
      { id: 'p1', text: 'Every Sunday analyze Downloads' },
      { currentDir: 'C:\\Users\\demo', selectedFiles: [] } as never
    );
    const steps = plan.plan?.steps ?? [];
    expect(steps.length).toBe(1);
    expect(steps[0].tool).toBe('create_automation');
    expect(steps[0].requiresConfirmation).toBe(true);
    const args = steps[0].args as { day: number; scopeDir: string; action: string };
    expect(args.day).toBe(0); // Sunday
    expect(args.action).toBe('cleanup_report');
    expect(args.scopeDir).toContain('Downloads');
  });
});

describe('Phase 21 — create_automation tool', () => {
  it('creates a report-only weekly automation for a real folder', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-p21-' ));
    const created = {
      id: 'auto-1',
      name: 'Weekly Downloads analysis',
      trigger: { kind: 'weekly' as const, day: 0, at: '09:00' },
      action: 'cleanup_report',
      scopeDir: dir,
      policy: 'report_only'
    };
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      createAutomation: vi.fn(async () => ({ ok: true, data: created }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('create_automation', { day: 0, at: '09:00', scopeDir: dir, action: 'cleanup_report' });
    expect(res.ok).toBe(true);
    expect(deps.createAutomation).toHaveBeenCalledTimes(1);
    const input = (deps.createAutomation as ReturnType<typeof vi.fn>).mock.calls[0][0] as { policy: string; scopeDir: string; trigger: { kind: string; day: number } };
    expect(input.policy).toBe('report_only'); // safe default — never auto-deletes
    expect(input.scopeDir).toBe(dir);
    expect(input.trigger).toEqual({ kind: 'weekly', day: 0, at: '09:00' });
    await fsp.rm(dir, { recursive: true, force: true });
  });

  it('refuses a non-existent folder before creating anything', async () => {
    const createAutomation = vi.fn(async () => ({ ok: true, data: {} }));
    const deps: ToolDeps = { ...createDefaultDeps(), createAutomation };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('create_automation', { day: 0, at: '09:00', scopeDir: 'C:\\definitely-not-here-xyz', action: 'analyze' });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/does not exist/i);
    expect(createAutomation).not.toHaveBeenCalled();
  });
});

describe('Phase 21 — execution HUD context stays explicit', () => {
  it('whole-PC scope is never downgraded to a user folder', () => {
    const i = parseIntent('Search my whole PC for zip files', { currentDir: 'C:\\Users\\someone' });
    expect(i.scope?.type).toBe('this_pc');
  });

  it('explicit drive scope beats current context', () => {
    const i = parseIntent('find videos on D drive', { currentDir: 'C:\\Users\\someone' });
    expect(i.scope?.type).toBe('specific_drive');
    expect(i.scope?.rootDir).toBe('D:\\');
  });
});
