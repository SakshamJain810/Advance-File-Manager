import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseIntent } from '../src/main/agent/intent';
import { createDefaultRegistry, createDefaultDeps } from '../src/main/agent/toolRegistry';
import type { ToolDeps } from '../src/main/agent/toolRegistry';
import type { VisionResult } from '../src/shared/agentTypes';

// ---------------------------------------------------------------------------
// Phase 17 — AI Vision foundation. No provider exists in the current build:
// the agent must resolve a REAL file and then report the honest
// not-configured state — never a fabricated analysis.
// ---------------------------------------------------------------------------

const NOT_CONFIGURED: VisionResult = {
  available: false,
  configured: false,
  status: 'not_configured',
  provider: null,
  error: 'Vision provider not configured.'
};

describe('Phase 17 — vision intents', () => {
  it('parses "analyze this image" as a vision request', () => {
    const i = parseIntent('analyze this image', { selectedFiles: ['C:\\photos\\a.jpg'] });
    expect(i.kind).toBe('vision_analyze');
    expect(i.targetPath).toBe('C:\\photos\\a.jpg');
  });

  it('parses "what is in this image?" as a vision request', () => {
    const i = parseIntent('what is in this image?', { selectedFiles: ['C:\\photos\\a.jpg'] });
    expect(i.kind).toBe('vision_analyze');
  });

  it('parses "use vision on this file" against the current selection', () => {
    const i = parseIntent('use vision on this file', { selectedFiles: ['C:\\docs\\scan.png'] });
    expect(i.kind).toBe('vision_analyze');
    expect(i.targetPath).toBe('C:\\docs\\scan.png');
  });

  it('resolves against the previous result set, not a guessed path', () => {
    const prev = [
      { name: 'shot1.png', path: 'C:\\shots\\shot1.png', kind: 'file' as const, size: 5, modified: 0 },
      { name: 'shot2.png', path: 'C:\\shots\\shot2.png', kind: 'file' as const, size: 9, modified: 0 }
    ];
    const i = parseIntent('analyze the largest one with vision', { previousResults: prev });
    expect(i.kind).toBe('vision_analyze');
    expect(i.targetPath).toBe('C:\\shots\\shot2.png');
  });

  it('never fires on an ordinary file-search phrase', () => {
    expect(parseIntent('find the image files').kind).not.toBe('vision_analyze');
    expect(parseIntent('search for png files').kind).not.toBe('vision_analyze');
  });
});

describe('Phase 17 — vision_analyze tool reports not-configured honestly', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'afm-vision-'));
  });
  afterEach(async () => {
    await fsp.rm(tmp, { recursive: true, force: true });
  });

  it('returns the honest not-configured state when no provider exists', async () => {
    const deps: ToolDeps = { ...createDefaultDeps(), analyzeVision: vi.fn(async () => NOT_CONFIGURED) };
    const reg = createDefaultRegistry(deps);
    const file = path.join(tmp, 'shot.png');
    await fsp.writeFile(file, 'png-data');
    const res = await reg.execute('vision_analyze', { path: file });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/not configured/i);
    expect((res.data as { status?: string })?.status).toBe('not_configured');
    // The honest state came through the provider abstraction — no fabrication.
    expect(deps.analyzeVision).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing file before calling the provider', async () => {
    const analyzeVision = vi.fn(async () => NOT_CONFIGURED);
    const deps: ToolDeps = { ...createDefaultDeps(), analyzeVision };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('vision_analyze', { path: path.join(tmp, 'nope.png') });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/does not exist/i);
    expect(analyzeVision).not.toHaveBeenCalled();
  });

  it('routes a REAL provider result through the interface without hardcoding', async () => {
    const real: VisionResult = {
      available: true,
      configured: true,
      status: 'ready',
      provider: 'test-vision',
      capabilities: ['image'],
      observations: [{ area: 'image', summary: 'A sunset photo.', details: {}, confidence: 0.9 }]
    };
    const deps: ToolDeps = { ...createDefaultDeps(), analyzeVision: vi.fn(async () => real) };
    const reg = createDefaultRegistry(deps);
    const file = path.join(tmp, 'sunset.png');
    await fsp.writeFile(file, 'png-data');
    const res = await reg.execute('vision_analyze', { path: file });
    expect(res.ok).toBe(true);
    const data = res.data as { status: string; provider: string; observations?: unknown[] };
    expect(data.status).toBe('ready');
    expect(data.provider).toBe('test-vision');
    expect((data.observations ?? []).length).toBe(1);
  });

  it('surfaces provider errors honestly', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      analyzeVision: vi.fn(async () => ({
        available: false,
        configured: true,
        status: 'error' as const,
        provider: 'test-vision',
        error: 'The vision model returned an error.'
      }))
    };
    const reg = createDefaultRegistry(deps);
    const file = path.join(tmp, 'x.png');
    await fsp.writeFile(file, 'data');
    const res = await reg.execute('vision_analyze', { path: file });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/returned an error/i);
  });
});
