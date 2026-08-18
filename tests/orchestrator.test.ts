import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AgentOrchestrator } from '../src/main/agent/orchestrator';
import { LocalHeuristicProvider, type LLMProvider } from '../src/main/agent/llmProvider';
import { createDefaultRegistry } from '../src/main/agent/toolRegistry';
import { needsConfirmation } from '../src/main/agent/safety';
import type {
  AgentEvent,
  AgentPlan,
  AgentPlanStep,
  AgentRequest,
  AgentSessionState,
  ToolName
} from '../src/shared/agentTypes';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-orch-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

let stepCounter = 0;
const defRegistry = createDefaultRegistry();
function makeStep(tool: ToolName, args: Record<string, unknown>, affectedPaths: string[], label?: string): AgentPlanStep {
  stepCounter += 1;
  const def = defRegistry.get(tool);
  const decision = needsConfirmation(def ?? { name: tool, description: tool, category: 'read', risk: 'read', argsSchema: [] }, affectedPaths.length);
  return {
    id: `step-${stepCounter}`,
    label: label ?? `Run ${tool}`,
    description: `Execute ${tool}.`,
    tool,
    args,
    risk: def?.risk ?? 'read',
    requiresConfirmation: decision.required,
    affectedPaths,
    status: 'pending'
  };
}

function makePlan(...steps: AgentPlanStep[]): AgentPlan {
  return {
    id: 'plan-test',
    summary: 'Test plan',
    explanation: 'A plan for testing.',
    confidence: 'high',
    steps,
    requiresConfirmation: steps.some((s) => s.requiresConfirmation),
    riskLevel: 'read'
  };
}

function makeProvider(plan: AgentPlan): LLMProvider {
  return {
    id: 'test-provider',
    name: 'Test',
    description: '',
    kind: 'local',
    configured: true,
    async generate() {
      return { text: 'test', provider: 'test' };
    },
    async plan() {
      return { explanation: plan.summary, confidence: 'high', plan };
    },
    buildFollowUp() {
      return null;
    }
  };
}

function makeOrchestrator(provider: LLMProvider, registry = createDefaultRegistry()): {
  orch: AgentOrchestrator;
  events: AgentEvent[];
  states: AgentSessionState[];
} {
  const events: AgentEvent[] = [];
  const states: AgentSessionState[] = [];
  const orch = new AgentOrchestrator({
    registry,
    provider,
    onEvent: (e) => events.push(e),
    onState: (s) => states.push(s),
    confirmationTimeoutMs: 2000
  });
  return { orch, events, states };
}

function waitForStatus(orch: AgentOrchestrator, status: AgentSessionState['status'], timeoutMs = 5000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const iv = setInterval(() => {
      if (orch.getState().status === status) {
        clearInterval(iv);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(iv);
        reject(new Error(`Timeout waiting for status ${status} (got ${orch.getState().status})`));
      }
    }, 5);
  });
}

async function write(p: string, content = 'x'): Promise<string> {
  const full = path.join(tmp, p);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content);
  return full;
}

function req(text: string, extra: Partial<AgentRequest> = {}): AgentRequest {
  return { id: 'req-test', text, ...extra };
}

describe('state machine', () => {
  it('runs a read-only plan to completion and emits HUD events', async () => {
    const plan = makePlan(makeStep('get_home_directory', {}, []));
    const { orch, events } = makeOrchestrator(makeProvider(plan));
    const res = await orch.submit(req('where is home?'));
    expect(res.status).toBe('completed');
    expect(res.results?.length).toBe(1);
    expect(res.results?.[0].ok).toBe(true);
    expect(res.execution).toBeDefined();
    expect(res.execution!.success).toBe(true);
    expect(res.execution!.planId).toBe('plan-test');
    const types = events.map((e) => e.type);
    expect(types).toContain('thinking');
    expect(types).toContain('planning');
    expect(types).toContain('executing');
    expect(types).toContain('verifying');
    expect(types).toContain('completed');
    expect(orch.getState().status).toBe('completed');
  });

  it('auto-executes low-risk create_folder without confirmation', async () => {
    const plan = makePlan(makeStep('create_folder', { path: tmp, name: 'Auto' }, [tmp]));
    const { orch } = makeOrchestrator(makeProvider(plan));
    const res = await orch.submit(req('create a folder called Auto'));
    expect(res.status).toBe('completed');
    expect(res.plan?.steps[0].status).toBe('completed');
    await expect(fsp.access(path.join(tmp, 'Auto'))).resolves.toBeUndefined();
  });

  it('rejects a second request while busy', async () => {
    const slowRegistry = createDefaultRegistry();
    slowRegistry.register(
      {
        name: 'list_directory',
        description: 'slow list',
        category: 'read',
        risk: 'read',
        argsSchema: [{ name: 'path', type: 'string', required: true, description: 'dir' }]
      },
      async () => {
        await new Promise((r) => setTimeout(r, 300));
        return { tool: 'list_directory', ok: true, data: [], durationMs: 300 };
      }
    );
    const plan = makePlan(makeStep('list_directory', { path: tmp }, []));
    const { orch } = makeOrchestrator(makeProvider(plan), slowRegistry);
    const first = orch.submit(req('first'));
    await waitForStatus(orch, 'executing');
    const second = await orch.submit(req('second'));
    expect(second.status).toBe('failed');
    expect(second.error?.code).toBe('busy');
    await first;
  });
});

describe('confirmation safety', () => {
  it('blocks destructive delete until confirmed; declining cancels', async () => {
    const file = await write('victim.txt');
    const plan = makePlan(makeStep('delete', { paths: [file] }, [file], 'Delete file'));
    const { orch, events } = makeOrchestrator(makeProvider(plan));

    const run = orch.submit(req('delete the file'));
    await waitForStatus(orch, 'awaiting_confirmation');
    const pending = orch.getState().pendingConfirmation;
    expect(pending).not.toBeNull();
    expect(pending!.steps[0].tool).toBe('delete');
    // File must still exist before confirmation.
    await expect(fsp.access(file)).resolves.toBeUndefined();

    const declined = await orch.confirm(pending!.id, false);
    expect(declined.ok).toBe(true);
    const res = await run;
    expect(res.status).toBe('cancelled');
    expect(res.message).toMatch(/declined/i);
    expect(events.some((e) => e.type === 'awaiting_confirmation')).toBe(true);
    await expect(fsp.access(file)).resolves.toBeUndefined();
  });

  it('executes destructive delete only after approval and verifies', async () => {
    const file = await write('victim.txt');
    const plan = makePlan(makeStep('delete', { paths: [file] }, [file]));
    const { orch } = makeOrchestrator(makeProvider(plan));

    const run = orch.submit(req('delete the file'));
    await waitForStatus(orch, 'awaiting_confirmation');
    const pending = orch.getState().pendingConfirmation!;
    await orch.confirm(pending.id, true);
    const res = await run;
    expect(res.status).toBe('completed');
    await expect(fsp.access(file)).rejects.toThrow();
    // verification info recorded
    const step = res.plan?.steps[0];
    const data = (step?.result?.data ?? {}) as { verification?: { ok: boolean; missing: number } };
    expect(data.verification?.ok).toBe(true);
  });

  it('confirmation is required for bulk moves', async () => {
    const files = await Promise.all([write('a.txt'), write('b.txt'), write('c.txt'), write('d.txt')]);
    const dest = path.join(tmp, 'dest');
    await fsp.mkdir(dest);
    const plan = makePlan(makeStep('move', { sources: files, destinationDir: dest }, files));
    const { orch } = makeOrchestrator(makeProvider(plan));
    const run = orch.submit(req('move 4 files'));
    await waitForStatus(orch, 'awaiting_confirmation');
    expect(orch.getState().pendingConfirmation!.affectedCount).toBe(4);
    await orch.confirm(orch.getState().pendingConfirmation!.id, true);
    await run;
    await expect(fsp.access(path.join(dest, 'a.txt'))).resolves.toBeUndefined();
  });

  it('re-gates destructive steps even if the provider stamps them as safe (defense in depth)', async () => {
    const file = await write('victim.txt');
    // Provider forgets to flag the delete step as needing confirmation.
    const step = makeStep('delete', { paths: [file] }, [file]);
    step.requiresConfirmation = false;
    const plan = makePlan(step);
    plan.requiresConfirmation = false;
    const { orch } = makeOrchestrator(makeProvider(plan));
    const run = orch.submit(req('delete the file'));
    await waitForStatus(orch, 'awaiting_confirmation');
    expect(orch.getState().pendingConfirmation).not.toBeNull();
    await orch.confirm(orch.getState().pendingConfirmation!.id, false);
    const res = await run;
    expect(res.status).toBe('cancelled');
    await expect(fsp.access(file)).resolves.toBeUndefined();
  });

  it('confirmation timeout auto-declines', async () => {
    const file = await write('victim.txt');
    const plan = makePlan(makeStep('delete', { paths: [file] }, [file]));
    const { orch } = makeOrchestrator(makeProvider(plan));
    const res = await orch.submit(req('delete'));
    expect(res.status).toBe('cancelled');
    await expect(fsp.access(file)).resolves.toBeUndefined();
  });
});

describe('failures and cancellation', () => {
  it('marks the run failed when a tool errors', async () => {
    const plan = makePlan(makeStep('get_file_info', { path: path.join(tmp, 'missing.txt') }, []));
    const { orch, events } = makeOrchestrator(makeProvider(plan));
    const res = await orch.submit(req('info'));
    expect(res.status).toBe('failed');
    expect(res.error).toBeDefined();
    expect(events.some((e) => e.type === 'failed')).toBe(true);
  });

  it('cancels a running plan between steps', async () => {
    const slowRegistry = createDefaultRegistry();
    slowRegistry.register(
      {
        name: 'list_directory',
        description: 'slow list',
        category: 'read',
        risk: 'read',
        argsSchema: [{ name: 'path', type: 'string', required: true, description: 'dir' }]
      },
      async (args) => {
        await new Promise((r) => setTimeout(r, 250));
        return { tool: 'list_directory', ok: true, data: [{ path: args.path as string }], durationMs: 250 };
      }
    );
    const plan = makePlan(
      makeStep('list_directory', { path: tmp }, [], 'Step A'),
      makeStep('list_directory', { path: tmp }, [], 'Step B')
    );
    const { orch } = makeOrchestrator(makeProvider(plan), slowRegistry);
    const run = orch.submit(req('two steps'));
    await waitForStatus(orch, 'executing');
    orch.cancel();
    const res = await run;
    expect(res.status).toBe('cancelled');
    const second = res.plan?.steps[1];
    expect(second?.status).toBe('cancelled');
  });

  it('confirms a confirmation id that does not exist is rejected', async () => {
    const { orch } = makeOrchestrator(makeProvider(makePlan(makeStep('get_home_directory', {}, []))));
    const res = await orch.confirm('nope', true);
    expect(res.ok).toBe(false);
  });
});

describe('end-to-end duplicate flow with the local provider', () => {
  it('scans, proposes a Recycle-Bin (trash) follow-up, waits, and removes on approval', async () => {
    const a = await write('a.txt', 'same-content');
    const b = await write('sub/b.txt', 'same-content');
    await write('c.txt', 'unique-content');

    const registry = createDefaultRegistry();
    // `trash` needs Electron's shell API; stub it with a real deletion so the
    // orchestrator flow (risk gating → confirmation → execution) is exercised.
    registry.register(
      { name: 'trash', description: 'trash stub', category: 'action', risk: 'high', argsSchema: [] },
      async (args) => {
        const paths = args.paths as string[];
        for (const p of paths) {
          await fsp.rm(p, { recursive: true, force: true });
        }
        return { tool: 'trash', ok: true, data: { moved: paths, failed: [] }, durationMs: 0 };
      }
    );
    const provider = new LocalHeuristicProvider(registry);
    const { orch, events } = makeOrchestrator(provider, registry);

    const run = orch.submit(req('find duplicate files', { context: { currentDir: tmp } }));
    await waitForStatus(orch, 'awaiting_confirmation');

    const pending = orch.getState().pendingConfirmation!;
    expect(pending.steps.length).toBe(1);
    expect(pending.steps[0].tool).toBe('trash');
    expect(pending.affectedCount).toBe(2);
    expect(events.some((e) => e.type === 'awaiting_confirmation')).toBe(true);

    await orch.confirm(pending.id, true);
    const res = await run;
    expect(res.status).toBe('completed');
    await expect(fsp.access(a)).rejects.toThrow();
    await expect(fsp.access(b)).rejects.toThrow();
    await expect(fsp.access(path.join(tmp, 'c.txt'))).resolves.toBeUndefined();
  });

  it('skips follow-up when there are no duplicates', async () => {
    await write('a.txt', 'one');
    await write('b.txt', 'two');
    const registry = createDefaultRegistry();
    const provider = new LocalHeuristicProvider(registry);
    const { orch } = makeOrchestrator(provider, registry);
    const res = await orch.submit(req('find duplicate files', { context: { currentDir: tmp } }));
    expect(res.status).toBe('completed');
    expect(res.plan?.steps.length).toBe(1);
  });
});
