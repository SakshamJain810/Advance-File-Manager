import { describe, expect, it, beforeEach } from 'vitest';
import { ProviderRegistry, providerRegistry, registerTestProvider } from '../src/main/providers/registry';

describe('Phase 18 — provider registry', () => {
  it('registers the internal providers with real capabilities', () => {
    const defs = providerRegistry.list();
    const kinds = new Set(defs.map((d) => d.kind));
    expect(defs.length).toBeGreaterThanOrEqual(9);
    // Core architecture kinds all present.
    for (const k of ['filesystem', 'windows', 'search', 'ai', 'vision', 'cloud', 'network', 'share', 'automation', 'content']) {
      expect(kinds.has(k as never), k).toBe(true);
    }
  });

  it('declares real capability sets', () => {
    const fs = providerRegistry.get('filesystem.local');
    expect(fs?.capabilities).toContain('list');
    expect(fs?.capabilities).toContain('copy');
    expect(fs?.configured).toBe(true);

    const share = providerRegistry.get('share.windows');
    expect(share?.capabilities).toContain('share');
  });

  it('reports cloud honestly as NOT CONFIGURED', () => {
    const cloud = providerRegistry.get('cloud.registry');
    expect(cloud?.configured).toBe(false);
    expect(cloud?.requiresAuth).toBe(true);
    expect(cloud?.unavailableReason?.length ?? 0).toBeGreaterThan(20);
  });

  it('reports vision honestly as not configured without a provider', () => {
    const vision = providerRegistry.get('vision.none');
    expect(vision?.configured).toBe(false);
    expect(vision?.unavailableReason).toContain('not configured');
  });

  it('withCapability finds only providers that support the op', () => {
    const shareable = providerRegistry.withCapability('share');
    expect(shareable.some((p) => p.id === 'share.windows')).toBe(true);
    expect(shareable.some((p) => p.id === 'cloud.registry')).toBe(false);
  });

  it('isKindAvailable reflects real configured state', () => {
    expect(providerRegistry.isKindAvailable('filesystem')).toBe(true);
    expect(providerRegistry.isKindAvailable('cloud')).toBe(false);
    expect(providerRegistry.isKindAvailable('vision')).toBe(false);
  });

  it('test provider registers and is discoverable', () => {
    const fresh = new ProviderRegistry();
    fresh.register({
      id: 'test.internal',
      name: 'Internal test provider',
      kind: 'filesystem',
      capabilities: ['read'],
      configured: true,
      read: true,
      write: false
    });
    expect(fresh.count()).toBe(1);
    expect(fresh.get('test.internal')?.name).toBe('Internal test provider');
    expect(fresh.withCapability('read').length).toBe(1);
    expect(fresh.isKindAvailable('filesystem')).toBe(true);
    expect(fresh.remove('test.internal')).toBe(true);
    expect(fresh.count()).toBe(0);
  });

  it('registerTestProvider is safe on the shared registry', () => {
    providerRegistry.remove('test.internal');
    registerTestProvider();
    expect(providerRegistry.get('test.internal')?.id).toBe('test.internal');
    providerRegistry.remove('test.internal');
  });

  it('REJECTS duplicate provider ids — the first declaration wins', () => {
    const fresh = new ProviderRegistry();
    const first = {
      id: 'dup.provider',
      name: 'Original',
      kind: 'filesystem' as const,
      capabilities: ['read'] as const,
      configured: true,
      read: true,
      write: false
    };
    const stale = { ...first, name: 'Stale duplicate' };
    expect(fresh.register(first)).toBe(true);
    // A stale/duplicate declaration can never silently replace the real one.
    expect(fresh.register(stale)).toBe(false);
    expect(fresh.count()).toBe(1);
    expect(fresh.get('dup.provider')?.name).toBe('Original');
  });

  it('update() changes an existing provider without registering a duplicate', () => {
    const fresh = new ProviderRegistry();
    const base = {
      id: 'stateful.provider',
      name: 'Before',
      kind: 'ai' as const,
      capabilities: ['read'] as const,
      configured: false,
      read: true,
      write: false
    };
    fresh.register(base);
    expect(fresh.update({ ...base, configured: true, name: 'After' })).toBe(true);
    expect(fresh.get('stateful.provider')?.configured).toBe(true);
    expect(fresh.count()).toBe(1);
  });

  it('unknown provider ids fail safely (undefined, never a crash or fake)', () => {
    expect(providerRegistry.get('does.not.exist')).toBeUndefined();
    const fresh = new ProviderRegistry();
    expect(fresh.update({ id: 'nope', name: 'x', kind: 'ai', capabilities: [], configured: false, read: false, write: false })).toBe(false);
    expect(fresh.remove('nope')).toBe(false);
  });

  it('NO credential material ever leaks through the registry declaration surface', () => {
    for (const p of providerRegistry.list()) {
      // Field names must not look like secrets.
      for (const key of Object.keys(p)) {
        expect(key.toLowerCase(), `${p.id}.${key}`).not.toMatch(/token|secret|password|api[_ ]?key|credential/);
      }
      // Free-form metadata must not contain secret-like keys or values.
      if (p.meta) {
        for (const [k, v] of Object.entries(p.meta)) {
          expect(k.toLowerCase(), `${p.id}.meta.${k}`).not.toMatch(/token|secret|password|api[_ ]?key|credential/);
          expect(String(v).toLowerCase(), `${p.id}.meta.${k}`).not.toMatch(/sk-[a-z0-9]{10,}|api[_-]?key\s*[:=]|password\s*[:=]|secret\s*[:=]/i);
        }
      }
      if (p.unavailableReason) {
        expect(p.unavailableReason.toLowerCase()).not.toMatch(/sk-[a-z0-9]{10,}|api[_-]?key\s*[:=]|password\s*[:=]/);
      }
    }
  });

  it('every consumer-facing helper queries the registry (single source of truth)', () => {
    // No hardcoded lists: all views derive from registry.list()/listByKind()/withCapability().
    const all = providerRegistry.list();
    expect(all.length).toBe(providerRegistry.count());
    expect([...new Set(all.map((p) => p.id))].length).toBe(all.length); // unique ids
    for (const k of ['filesystem', 'windows', 'search', 'ai', 'vision', 'cloud', 'network', 'share', 'automation', 'content']) {
      expect(providerRegistry.listByKind(k as never).every((p) => p.kind === k)).toBe(true);
    }
  });
});
