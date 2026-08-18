import { describe, it, expect } from 'vitest';
import { dedupe, orderDestinations, matchDestination } from '../src/main/shareSendTo';
import type { ShareDestination } from '../src/shared/shareTypes';
import { destinationCompatible } from '../src/renderer/controllers/shareSendToController';
import { parseIntent } from '../src/main/agent/intent';
import { createDefaultRegistry, type ToolDeps } from '../src/main/agent/toolRegistry';

function dest(partial: Partial<ShareDestination> & { displayName: string }): ShareDestination {
  return {
    id: `id:${partial.displayName.toLowerCase()}`,
    displayName: partial.displayName,
    category: 'windows',
    type: 'send_to',
    source: 'sendto_folder',
    availability: 'available',
    supportsFiles: true,
    supportsFolders: true,
    supportsMultiple: true,
    ...partial
  };
}

describe('dedupe — one clean destination per real target', () => {
  it('merges a SendTo .lnk and the same-name shell folder, keeping the folder', () => {
    const merged = dedupe([
      dest({ displayName: 'Documents', id: 'sendto:documents', type: 'send_to', source: 'sendto_folder' }),
      dest({ displayName: 'Documents', id: 'folder:documents', type: 'folder_destination', source: 'user_shell_folder' })
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].type).toBe('folder_destination');
  });

  it('keeps genuinely different destinations with the same name apart by operation family', () => {
    const out = dedupe([
      dest({ displayName: 'Photos', id: 'sendto:photos', type: 'send_to' }),
      dest({ displayName: 'Photos', id: 'share:photos', type: 'share_target', source: 'share_contract' })
    ]);
    // send_to + share_target are different operation families → both kept.
    expect(out).toHaveLength(2);
  });

  it('keeps the native share sheet exactly once', () => {
    const out = dedupe([dest({ displayName: 'Open Windows Share Sheet', id: 'share_sheet', type: 'native_share_sheet' })]);
    expect(out).toHaveLength(1);
  });
});

describe('orderDestinations — deterministic, never random', () => {
  it('orders windows → applications → share_sheet', () => {
    const out = orderDestinations([
      dest({ displayName: 'Open Windows Share Sheet', id: 'share_sheet', type: 'native_share_sheet', category: 'share_sheet' }),
      dest({ displayName: 'Teams', id: 'share:teams', type: 'share_target', category: 'application' }),
      dest({ displayName: 'Desktop', id: 'folder:desktop', type: 'folder_destination' })
    ]);
    expect(out.map((d) => d.displayName)).toEqual(['Desktop', 'Teams', 'Open Windows Share Sheet']);
  });
});

describe('matchDestination — agent resolution against the real registry', () => {
  const registry = [
    dest({ displayName: 'Desktop', id: 'folder:desktop', type: 'folder_destination' }),
    dest({ displayName: 'Bluetooth File Transfer', id: 'sendto:bluetooth', type: 'send_to' }),
    dest({ displayName: 'Microsoft Teams', id: 'share:teams', type: 'share_target' }),
    dest({ displayName: 'Open Windows Share Sheet', id: 'share_sheet', type: 'native_share_sheet' })
  ];

  it('exact name match wins', () => {
    const r = matchDestination('Desktop', registry);
    expect(r.exact?.id).toBe('folder:desktop');
  });

  it('contains match finds Bluetooth', () => {
    const r = matchDestination('bluetooth', registry);
    expect(r.candidates.map((d) => d.displayName)).toContain('Bluetooth File Transfer');
  });

  it('matches the share sheet phrase', () => {
    const r = matchDestination('windows share sheet', registry);
    expect(r.candidates.map((d) => d.displayName)).toContain('Open Windows Share Sheet');
  });

  it('honestly reports an unavailable destination', () => {
    const r = matchDestination('WhatsApp', registry);
    expect(r.exact).toBeNull();
    expect(r.candidates).toHaveLength(0);
  });

  it('treats multiple contains matches as ambiguous', () => {
    const r = matchDestination('t', registry);
    expect(r.exact).toBeNull();
    expect(r.candidates.length).toBeGreaterThan(1);
  });
});

describe('destinationCompatible — no operation guaranteed to fail', () => {
  it('blocks multi-selection when the destination cannot take multiple items', () => {
    const d = dest({ displayName: 'Single', supportsMultiple: false });
    expect(destinationCompatible(d, ['file', 'file'])).toBe(false);
    expect(destinationCompatible(d, ['file'])).toBe(true);
  });

  it('blocks folders when the destination cannot receive folders', () => {
    const d = dest({ displayName: 'Files only', supportsFolders: false });
    expect(destinationCompatible(d, ['directory'])).toBe(false);
    expect(destinationCompatible(d, ['file'])).toBe(true);
  });

  it('accepts mixed file+folder selections when supported', () => {
    const d = dest({ displayName: 'Everything', supportsFolders: true, supportsMultiple: true });
    expect(destinationCompatible(d, ['file', 'directory'])).toBe(true);
  });
});

describe('parseIntent — agent natural language for Share / Send To', () => {
  const ctx = { selectedFiles: ['C:\\a.txt'] };

  it('"Send this to WhatsApp"', () => {
    const i = parseIntent('Send this to WhatsApp', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery).toMatch(/whatsapp/i);
    expect(i.targetPaths).toEqual(['C:\\a.txt']);
  });

  it('"Share this with Teams"', () => {
    const i = parseIntent('Share this with Teams', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery).toMatch(/teams/i);
  });

  it('"Send it to my Desktop" resolves the real folder (no hardcoded user)', () => {
    const i = parseIntent('Send it to my Desktop', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery?.toLowerCase()).toContain('desktop');
  });

  it('"Send these files to Desktop"', () => {
    const i = parseIntent('Send these files to Desktop', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery?.toLowerCase()).toBe('desktop');
  });

  it('"Share these files" defaults to the native share sheet', () => {
    const i = parseIntent('Share these files', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery).toMatch(/share sheet/i);
  });

  it('"Open the Windows share sheet"', () => {
    const i = parseIntent('Open the Windows share sheet', ctx);
    expect(i.kind).toBe('share_send');
    expect(i.destinationQuery).toMatch(/share sheet/i);
  });

  it('does NOT hijack "send me the report"', () => {
    const i = parseIntent('Send me the report', ctx);
    expect(i.kind).not.toBe('share_send');
  });

  it('does NOT hijack "move this to D:\\Archive"', () => {
    const i = parseIntent('Move this to D:\\Archive', ctx);
    expect(i.kind).not.toBe('share_send');
  });
});

describe('toolRegistry — share_send tool', () => {
  it('is registered, low-risk and maps execution results honestly', async () => {
    const deps = {
      shareSendTo: async (query: string, paths: string[]) => ({
        ok: true as const,
        data: query.includes('missing')
          ? { ok: false as const, error: '"missing" is not available as a Windows share destination on this PC.' }
          : { ok: true as const, executed: `Sent ${paths.length} item(s) to ${query}` }
      })
    };
    const reg = createDefaultRegistry(deps as unknown as ToolDeps);
    const def = reg.get('share_send');
    expect(def).toBeDefined();
    expect(def?.risk).toBe('low');

    const ok = await reg.execute('share_send', { paths: ['C:\\a.txt'], destinationQuery: 'Desktop' });
    expect(ok.ok).toBe(true);
    expect((ok.data as { executed?: string }).executed).toContain('Desktop');

    const bad = await reg.execute('share_send', { paths: ['C:\\a.txt'], destinationQuery: 'missing app' });
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/not available/);

    // Missing required "paths" is rejected by the schema before execution.
    const noPaths = await reg.execute('share_send', { destinationQuery: 'Desktop' });
    expect(noPaths.ok).toBe(false);
    expect(noPaths.error).toMatch(/paths/);
  });
});
