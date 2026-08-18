import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { AgentOrchestrator } from '../src/main/agent/orchestrator';
import { LocalHeuristicProvider } from '../src/main/agent/llmProvider';
import { createDefaultRegistry } from '../src/main/agent/toolRegistry';
import type { AgentEvent, AgentRequest, AgentSessionState } from '../src/shared/agentTypes';

let tmp: string;

beforeEach(async () => {
  tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-p5-orch-'));
});

afterEach(async () => {
  await fsp.rm(tmp, { recursive: true, force: true });
});

function makeOrchestrator(registry = createDefaultRegistry()): {
  orch: AgentOrchestrator;
  events: AgentEvent[];
} {
  const events: AgentEvent[] = [];
  const orch = new AgentOrchestrator({
    registry,
    provider: new LocalHeuristicProvider(registry),
    onEvent: (e) => events.push(e),
    onState: () => undefined,
    confirmationTimeoutMs: 3000
  });
  return { orch, events };
}

function waitForStatus(orch: AgentOrchestrator, status: AgentSessionState['status'], timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const iv = setInterval(() => {
      if (orch.getState().status === status) {
        clearInterval(iv);
        resolve();
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(iv);
        reject(new Error(`Timeout waiting for ${status} (got ${orch.getState().status})`));
      }
    }, 5);
  });
}

function req(text: string, context: Record<string, unknown> = {}): AgentRequest {
  return { id: 'req', text, context };
}

async function write(p: string, content = 'x'): Promise<string> {
  const full = path.join(tmp, p);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content);
  return full;
}

describe('destination recovery (spec §29)', () => {
  it('asks before creating a missing destination, then creates it and retries the move', async () => {
    const file = await write('a.txt');
    const missingDest = path.join(tmp, 'does-not-exist');
    const { orch, events } = makeOrchestrator();

    // A single move to a real path that does not exist on disk → the move
    // executor attaches a recovery, which must be gated behind confirmation.
    const run = orch.submit(req(`move this file to ${missingDest}`, {
      currentDir: tmp,
      selectedFiles: [file]
    }));
    await waitForStatus(orch, 'awaiting_confirmation');
    const pending = orch.getState().pendingConfirmation!;
    expect(pending.steps[0].tool).toBe('create_folder');
    await orch.confirm(pending.id, true);

    const res = await run;
    expect(res.status).toBe('completed');
    await expect(fsp.access(path.join(missingDest, 'a.txt'))).resolves.toBeUndefined();
    expect(events.some((e) => e.type === 'awaiting_confirmation')).toBe(true);
    expect(events.some((e) => e.type === 'info' && /recovered/i.test(e.message))).toBe(true);
  });

  it('declining the recovery leaves everything untouched and reports failure', async () => {
    const file = await write('b.txt');
    const missingDest = path.join(tmp, 'never-created');
    const { orch } = makeOrchestrator();
    const run = orch.submit(req(`move this file to ${missingDest}`, {
      currentDir: tmp,
      selectedFiles: [file]
    }));
    await waitForStatus(orch, 'awaiting_confirmation');
    await orch.confirm(orch.getState().pendingConfirmation!.id, false);
    const res = await run;
    expect(res.status).toBe('failed');
    expect(res.message).toMatch(/does not exist/i);
    // No folder was created and the file still exists at the source.
    await expect(fsp.access(path.join(missingDest, 'b.txt'))).rejects.toThrow();
    await expect(fsp.access(file)).resolves.toBeUndefined();
  });

  it('runs no recovery for failures without a suggestion', async () => {
    const dest = path.join(tmp, 'dest-no-recovery');
    await fsp.mkdir(dest);
    const { orch, events } = makeOrchestrator();
    const res = await orch.submit(req(`move this file to ${dest}`, {
      currentDir: tmp,
      selectedFiles: [path.join(tmp, 'nope.txt')]
    }));
    expect(res.status).toBe('failed');
    expect(events.some((e) => e.type === 'failed')).toBe(true);
  });
});

describe('zero-match reporting (spec §9)', () => {
  it('reports "No matching files found" instead of claiming success', async () => {
    // Empty folder — a .pdf search finds nothing.
    const { orch } = makeOrchestrator();
    const res = await orch.submit(req('find pdf files here', { currentDir: tmp }));
    expect(res.status).toBe('completed');
    expect(res.message).toMatch(/no matching files found/i);
  });

  it('reports zero matches and proposes no mutation for find-then-act', async () => {
    const { orch } = makeOrchestrator();
    const res = await orch.submit(req('find all zip files and move them to D:\\Archive', {
      currentDir: tmp,
      previousResults: []
    }));
    expect(res.status).toBe('completed');
    expect(res.message).toMatch(/no matching files found/i);
    // Only the read-only search step ran — no move was proposed or executed.
    expect(res.plan?.steps.length).toBe(1);
    expect(res.plan?.steps[0].status).toBe('completed');
  });
});

describe('structured partial failures (spec §14/§15)', () => {
  it('reports per-item failures instead of a blanket error', async () => {
    const good = await write('ok.txt');
    const gone = path.join(tmp, 'missing-src.txt');
    const dest = path.join(tmp, 'dest');
    await fsp.mkdir(dest);

    const registry = createDefaultRegistry();
    const { orch } = makeOrchestrator(registry);
    const run = orch.submit(req(`move these files to ${dest}`, {
      currentDir: tmp,
      selectedFiles: [good, gone]
    }));
    // 2 items ≤ threshold 3 → no bulk gate; move runs and partially fails.
    const res = await run;
    expect(res.status).toBe('completed');
    const moveStep = res.plan?.steps[0];
    expect(moveStep?.result?.ok).toBe(true);
    const data = moveStep?.result?.data as {
      pasted?: string[];
      failed?: { path: string; error: string }[];
      sourceCount?: number;
    };
    expect(data?.pasted).toEqual([path.join(dest, 'ok.txt')]);
    expect(data?.failed?.length).toBe(1);
    expect(data?.failed?.[0].path).toBe(gone);
    expect(data?.sourceCount).toBe(2);
    // The completed summary never hides the failure.
    expect(res.message).toMatch(/1 item\(s\) failed/i);
  });

  it('move executor attaches a recovery for a missing destination', async () => {
    const good = await write('c.txt');
    const missingDest = path.join(tmp, 'missing');
    const registry = createDefaultRegistry();
    const res = await registry.execute('move', { sources: [good], destinationDir: missingDest });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/does not exist/i);
    expect(res.recovery).toBeDefined();
    expect(res.recovery!.tool).toBe('create_folder');
    expect(res.recovery!.args).toEqual({ path: tmp, name: 'missing' });
  });
});

describe('restore tool plumbing', () => {
  it('restore is registered, medium-risk, and returns a structured result on failure', async () => {
    const registry = createDefaultRegistry();
    const def = registry.get('restore');
    expect(def).toBeDefined();
    expect(def!.risk).toBe('medium');
    // No real Recycle Bin in CI — the honest error must come back structured.
    const res = await registry.execute('restore', { name: 'ghost-file.pdf' });
    expect(res.ok).toBe(false);
    expect(res.error).toBeTruthy();
  });
});

describe('cancel from the chat', () => {
  it('stops a running request without side effects', async () => {
    const file = await write('keep.txt');
    const { orch } = makeOrchestrator();
    // Delete 6 files (bulk gate) → waiting for confirmation.
    const files = await Promise.all(
      Array.from({ length: 6 }, (_, i) => write(`bulk-${i}.txt`))
    );
    const run = orch.submit(req('delete these files', {
      currentDir: tmp,
      previousResults: files.map((p) => ({ path: p, name: path.basename(p), kind: 'file', size: 1, modified: Date.now() }))
    }));
    await waitForStatus(orch, 'awaiting_confirmation');
    orch.cancel();
    const res = await run;
    expect(res.status).toBe('cancelled');
    await expect(fsp.access(file)).resolves.toBeUndefined();
    for (const f of files) await expect(fsp.access(f)).resolves.toBeUndefined();
  });
});


