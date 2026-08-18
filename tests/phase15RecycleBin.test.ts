import { describe, it, expect, vi } from 'vitest';
import { parseIntent } from '../src/main/agent/intent';
import { createDefaultRegistry, createDefaultDeps } from '../src/main/agent/toolRegistry';
import type { ToolDeps } from '../src/main/agent/toolRegistry';
import { needsConfirmation } from '../src/main/agent/safety';

// ---------------------------------------------------------------------------
// Phase 15 — Recycle Bin agent surface: list / restore-all / empty intents and
// the restore_items + empty_recycle_bin tools. Real discovery only: item names
// come from the (stubbed) OS list, never invented.
// ---------------------------------------------------------------------------

describe('Phase 15 — recycle bin intents', () => {
  it('parses "show my recycle bin" as a real list', () => {
    const i = parseIntent('show my recycle bin');
    expect(i.kind).toBe('list_recycle_bin');
  });

  it('parses "what is in the recycle bin?" as a list', () => {
    const i = parseIntent('what is in the recycle bin?');
    expect(i.kind).toBe('list_recycle_bin');
  });

  it('parses "empty the recycle bin" as a destructive empty intent', () => {
    const i = parseIntent('empty the recycle bin');
    expect(i.kind).toBe('empty_recycle_bin');
    expect(i.explanation).toMatch(/confirmation/i);
  });

  it('parses "restore report.pdf" as a single restore', () => {
    const i = parseIntent('restore report.pdf from the recycle bin');
    expect(i.kind).toBe('restore');
    expect(i.restoreAll).not.toBe(true);
    expect(i.targetName).toBe('report.pdf');
  });

  it('parses "restore all" / "restore everything" / "restore these" as restore-all', () => {
    expect(parseIntent('restore everything from the recycle bin').kind).toBe('restore');
    expect(parseIntent('restore everything from the recycle bin').restoreAll).toBe(true);
    expect(parseIntent('restore all items').restoreAll).toBe(true);
    expect(parseIntent('restore these').restoreAll).toBe(true);
  });

  it('never confuses a search phrase with an empty intent', () => {
    const i = parseIntent('find empty folders on D drive');
    expect(i.kind).not.toBe('empty_recycle_bin');
  });
});

describe('Phase 15 — restore_items tool (real discovery only)', () => {
  const bin = [
    { name: 'old.docx', originalPath: 'D:\\Docs', size: 100, dateDeleted: 1700000000000, isFolder: false },
    { name: 'photo.png', originalPath: 'C:\\Users\\me\\Pictures', size: 50, dateDeleted: 1700000000000, isFolder: false }
  ];

  it('restores ALL items when all:true — discovered from the real list', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      listRecycleBin: () => Promise.resolve({ ok: true, data: bin }),
      restoreRecycleBinItem: vi.fn(async (name: string) =>
        ({ ok: true, data: `C:\\restored\\${name}` })
      )
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('restore_items', { all: true });
    expect(res.ok).toBe(true);
    const data = res.data as { restoredCount: number; restored: string[]; failed: unknown[] };
    expect(data.restoredCount).toBe(2);
    expect(deps.restoreRecycleBinItem).toHaveBeenCalledTimes(2);
  });

  it('restores only the NAMED items, matched against the real list', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      listRecycleBin: () => Promise.resolve({ ok: true, data: bin }),
      restoreRecycleBinItem: vi.fn(async () => ({ ok: true, data: 'C:\\restored\\x' }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('restore_items', { names: ['old.docx'] });
    expect(res.ok).toBe(true);
    expect((res.data as { restoredCount: number }).restoredCount).toBe(1);
    expect(deps.restoreRecycleBinItem).toHaveBeenCalledTimes(1);
  });

  it('reports partial failures honestly instead of claiming full success', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      listRecycleBin: () => Promise.resolve({ ok: true, data: bin }),
      restoreRecycleBinItem: vi.fn(async (name: string) =>
        name === 'old.docx'
          ? { ok: true, data: 'D:\\Docs\\old.docx' }
          : { ok: false, error: 'Original location no longer exists.' }
      )
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('restore_items', { all: true });
    expect(res.ok).toBe(false);
    const data = res.data as { restoredCount: number; failed: { name: string; error: string }[] };
    expect(data.restoredCount).toBe(1);
    expect(data.failed).toHaveLength(1);
    expect(res.error).toMatch(/could not be restored/i);
  });

  it('honestly reports an empty bin — never fabricates items', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      listRecycleBin: () => Promise.resolve({ ok: true, data: [] })
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('restore_items', { all: true });
    expect(res.ok).toBe(true);
    expect((res.data as { restoredCount: number }).restoredCount).toBe(0);
    expect((res.data as { message: string }).message).toMatch(/empty/i);
  });

  it('rejects when neither all nor names are given', async () => {
    const reg = createDefaultRegistry();
    const res = await reg.execute('restore_items', {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/no items specified/i);
  });
});

describe('Phase 15 — empty_recycle_bin tool is destructive and confirmation-gated', () => {
  it('is registered with destructive risk so needsConfirmation requires approval', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      emptyRecycleBin: vi.fn(async () => ({ ok: true }))
    };
    const reg = createDefaultRegistry(deps);
    const def = reg.get('empty_recycle_bin');
    expect(def).toBeDefined();
    expect(def!.risk).toBe('destructive');
    // Safety policy: destructive risk ⇒ always requires user confirmation.
    expect(needsConfirmation(def!, 0).required).toBe(true);

    const res = await reg.execute('empty_recycle_bin', {});
    expect(res.ok).toBe(true);
    expect(deps.emptyRecycleBin).toHaveBeenCalledTimes(1);
  });

  it('surfaces real OS failures instead of claiming success', async () => {
    const deps: ToolDeps = {
      ...createDefaultDeps(),
      emptyRecycleBin: vi.fn(async () => ({ ok: false, error: 'Windows could not empty the Recycle Bin.' }))
    };
    const reg = createDefaultRegistry(deps);
    const res = await reg.execute('empty_recycle_bin', {});
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/could not empty/i);
  });
});
