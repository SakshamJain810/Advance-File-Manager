import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { LocalHeuristicProvider } from '../src/main/agent/llmProvider';
import { createDefaultRegistry } from '../src/main/agent/toolRegistry';
import { needsConfirmation } from '../src/main/agent/safety';
import type { AgentPlanStep, AgentRequest, ToolResult } from '../src/shared/agentTypes';
import type { FileEntry } from '../src/shared/types';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-p5-provider-'));
  // Point the user home at the temp dir so organize destinations are
  // controlled and never touch the real user profile (os.homedir() reads
  // these env vars on every call — no module mocking needed).
  process.env.USERPROFILE = tmp;
  process.env.HOME = tmp;
});

afterEach(async () => {
  delete process.env.USERPROFILE;
  delete process.env.HOME;
  await fsp.rm(tmp, { recursive: true, force: true });
});

function req(text: string, context: Record<string, unknown> = {}): AgentRequest {
  return { id: 'req', text, context };
}

/** The orchestrator calls provider.plan(request, request.context) — mirror that. */
async function plan(provider: LocalHeuristicProvider, text: string, context: Record<string, unknown> = {}) {
  const request = req(text, context);
  return provider.plan(request, request.context);
}

function result(tool: AgentPlanStep['tool'], data: unknown): ToolResult {
  return { tool, ok: true, data, durationMs: 0 };
}

describe('find_and_act planning', () => {
  it('plans a read-only search step carrying a follow-up mutation instruction', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const res = await plan(provider, 'Find all ZIP files larger than 500 MB and move them to D:\\Archive', { currentDir: tmp });
    const steps = res.plan.steps;
    expect(steps.length).toBe(1);
    const searchStep = steps[0];
    expect(searchStep.tool).toBe('search_by_size');
    expect(searchStep.requiresConfirmation).toBe(false);
    expect(searchStep.followUp).toBeDefined();
    expect(searchStep.followUp!.kind).toBe('move_results');
    expect(searchStep.followUp!.tool).toBe('move');
    expect(searchStep.followUp!.args.destinationDir).toBe('D:\\Archive');
    expect(searchStep.followUp!.pathsKey).toBe('sources');
  });

  it('proposes the mutation with real result paths and a confirmation gate', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Find all PDFs and move them to D:\\Archive', { currentDir: tmp })).plan;
    const searchStep = planned.steps[0];
    const matches = [
      { path: path.join(tmp, 'a.pdf'), name: 'a.pdf', kind: 'file', size: 10, modified: Date.now() },
      { path: path.join(tmp, 'b.pdf'), name: 'b.pdf', kind: 'file', size: 20, modified: Date.now() },
      { path: path.join(tmp, 'c.pdf'), name: 'c.pdf', kind: 'file', size: 30, modified: Date.now() },
      { path: path.join(tmp, 'd.pdf'), name: 'd.pdf', kind: 'file', size: 40, modified: Date.now() }
    ];
    const followUps = await provider.buildFollowUp(searchStep, result('search_by_extension', { matches }));
    expect(followUps).not.toBeNull();
    const moveStep = followUps![0];
    expect(moveStep.tool).toBe('move');
    expect(moveStep.args.sources).toEqual(matches.map((m) => m.path));
    expect(moveStep.args.destinationDir).toBe('D:\\Archive');
    expect(moveStep.affectedPaths).toEqual(matches.map((m) => m.path));
    // Bulk move (4 > threshold 3) must require confirmation.
    const def = createDefaultRegistry().get('move')!;
    expect(moveStep.requiresConfirmation).toBe(needsConfirmation(def, 4).required);
    expect(moveStep.requiresConfirmation).toBe(true);
  });

  it('proposes NO mutation when the search returns zero matches', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Find all PDFs and move them to D:\\Archive', { currentDir: tmp })).plan;
    const searchStep = planned.steps[0];
    const followUps = await provider.buildFollowUp(searchStep, result('search_by_extension', { matches: [] }));
    expect(followUps).toBeNull();
  });

  it('trash follow-up for "Delete the old installers" carries Recycle-Bin paths + confirmation', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Delete the old installers', { currentDir: tmp })).plan;
    const searchStep = planned.steps[0];
    expect(searchStep.tool).toBe('search_by_date');
    const matches = [
      { path: path.join(tmp, 'setup.exe'), name: 'setup.exe', kind: 'file', size: 100, modified: Date.now() - 400 * 24 * 3600 * 1000 }
    ];
    const followUps = await provider.buildFollowUp(searchStep, result('search_by_date', { matches }));
    const trashStep = followUps![0];
    expect(trashStep.tool).toBe('trash');
    expect(trashStep.args.paths).toEqual([path.join(tmp, 'setup.exe')]);
    expect(trashStep.requiresConfirmation).toBe(true);
  });
});

describe('organize planning', () => {
  it('plans an analysis step that proposes confirmed category moves (only real destinations)', async () => {
    await fsp.mkdir(path.join(tmp, 'Pictures'));
    await fsp.mkdir(path.join(tmp, 'Videos'));

    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Organize my Downloads', { currentDir: tmp })).plan;
    expect(planned.steps.length).toBe(1);
    const analyze = planned.steps[0];
    expect(analyze.tool).toBe('list_directory');
    expect(analyze.followUp?.kind).toBe('organize');

    const entries: FileEntry[] = [
      { path: path.join(tmp, 'pic.jpg'), name: 'pic.jpg', kind: 'file', size: 10, modified: Date.now() },
      { path: path.join(tmp, 'clip.mp4'), name: 'clip.mp4', kind: 'file', size: 20, modified: Date.now() },
      { path: path.join(tmp, 'notes.txt'), name: 'notes.txt', kind: 'file', size: 5, modified: Date.now() },
      { path: path.join(tmp, 'app.ts'), name: 'app.ts', kind: 'file', size: 3, modified: Date.now() }
    ];
    const followUps = await provider.buildFollowUp(analyze, result('list_directory', { entries }));
    expect(followUps).not.toBeNull();
    const byDest = new Map(followUps!.map((s) => [String(s.args.destinationDir), s]));
    // Pictures and Videos exist → proposed moves; Documents/Archives do not
    // exist in the temp home → never proposed (no silent mkdir).
    expect(byDest.has(path.join(tmp, 'Pictures'))).toBe(true);
    expect(byDest.has(path.join(tmp, 'Videos'))).toBe(true);
    expect(byDest.has(path.join(tmp, 'Documents'))).toBe(false);
    expect(byDest.has(path.join(tmp, 'Archives'))).toBe(false);
    // Code files are never organized.
    const picStep = byDest.get(path.join(tmp, 'Pictures'))!;
    expect(picStep.args.sources).toEqual([path.join(tmp, 'pic.jpg')]);
    expect(picStep.requiresConfirmation).toBe(true);
  });

  it('returns no organize plan when the folder is empty', async () => {
    await fsp.mkdir(path.join(tmp, 'Pictures'));
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Organize my Downloads', { currentDir: tmp })).plan;
    const analyze = planned.steps[0];
    expect(await provider.buildFollowUp(analyze, result('list_directory', { entries: [] }))).toBeNull();
  });
});

describe('cleanup plan', () => {
  it('proposes a Recycle-Bin plan after cleanup analysis, always confirmation-gated', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Clean my Downloads', { currentDir: tmp })).plan;
    const scanStep = planned.steps[0];
    expect(scanStep.tool).toBe('find_cleanup_candidates');
    expect(scanStep.requiresConfirmation).toBe(false);

    const candidates = [
      { path: path.join(tmp, 'junk.tmp'), name: 'junk.tmp', size: 100, modified: Date.now(), category: 'temp', reason: 'temp' }
    ];
    const followUps = await provider.buildFollowUp(scanStep, result('find_cleanup_candidates', { candidates }));
    const trashStep = followUps![0];
    expect(trashStep.tool).toBe('trash');
    expect(trashStep.args.paths).toEqual([path.join(tmp, 'junk.tmp')]);
    expect(trashStep.requiresConfirmation).toBe(true);
    expect(trashStep.description).toMatch(/Recycle Bin|confirmation/i);
  });

  it('proposes no cleanup plan when there are no candidates (analysis only)', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Clean my Downloads', { currentDir: tmp })).plan;
    const scanStep = planned.steps[0];
    expect(await provider.buildFollowUp(scanStep, result('find_cleanup_candidates', { candidates: [] }))).toBeNull();
  });
});

describe('restore / result-set action plans', () => {
  it('plans a restore step for a named Recycle Bin item', async () => {
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const planned = (await plan(provider, 'Restore report.pdf')).plan;
    expect(planned.steps.length).toBe(1);
    expect(planned.steps[0].tool).toBe('restore');
    expect(planned.steps[0].args.name).toBe('report.pdf');
  });

  it('plans a move over the previous result set without rescanning (spec §8/§32)', async () => {
    const prev = [
      { path: path.join(tmp, 'a.pdf'), name: 'a.pdf', kind: 'file', size: 10, modified: Date.now() },
      { path: path.join(tmp, 'b.pdf'), name: 'b.pdf', kind: 'file', size: 20, modified: Date.now() }
    ];
    const provider = new LocalHeuristicProvider(createDefaultRegistry());
    const res = await plan(provider, 'Move those to D:\\Archive', { currentDir: tmp, previousResults: prev });
    const p = res.plan;
    expect(p.steps.length).toBe(1);
    expect(p.steps[0].tool).toBe('move');
    expect(p.steps[0].args.sources).toEqual([path.join(tmp, 'a.pdf'), path.join(tmp, 'b.pdf')]);
    expect(p.steps[0].args.destinationDir).toBe('D:\\Archive');
  });
});
