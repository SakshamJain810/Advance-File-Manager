import { describe, it, expect, vi, afterEach } from 'vitest';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { CredentialStore, type SecretCipher } from '../src/main/credentialStore';
import {
  validateBaseUrl,
  resolveBaseUrl,
  providerDescriptor,
  PROVIDER_DESCRIPTORS,
  listModels,
  detectModelCapabilities,
  testConnection,
  type ChatMessage
} from '../src/main/providers/aiProviderClient';
import { AIProviderStore } from '../src/main/providers/aiProviderStore';
import { refreshAIRuntime, remoteAuthMissing } from '../src/main/providers/aiRuntime';
import { providerRegistry } from '../src/main/providers/registry';
import type { AIProviderConfig, AIProviderKind, AIProviderStatus } from '../src/shared/providerTypes';

// ---------------------------------------------------------------------------
// AI Provider tests — no real network (global fetch is stubbed per test) and
// no real user data (temp dirs only). Credentials use an injectable cipher.
// ---------------------------------------------------------------------------

const TEST_CIPHER: SecretCipher = {
  encrypt: (plain: string) => Buffer.from(plain, 'utf8').toString('base64'),
  decrypt: (b64: string) => Buffer.from(b64, 'base64').toString('utf8'),
  isAvailable: () => true
};

async function tmpDir(prefix: string): Promise<string> {
  return fsp.mkdtemp(path.join(os.tmpdir(), `afm-${prefix}-`));
}

async function rmrf(p: string): Promise<void> {
  await fsp.rm(p, { recursive: true, force: true });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('provider descriptors', () => {
  it('registers all five provider families with real metadata', () => {
    const ids = PROVIDER_DESCRIPTORS.map((d) => d.id);
    expect(ids).toEqual(
      expect.arrayContaining(['ollama', 'openai', 'openai_compatible', 'gemini', 'anthropic', 'openrouter'])
    );
    const ollama = providerDescriptor('ollama');
    expect(ollama.kind).toBe('local');
    expect(ollama.defaultBaseUrl).toBe('http://localhost:11434');
    expect(ollama.requiresKey).toBe(false);
    expect(providerDescriptor('openai').requiresKey).toBe(true);
  });

  it('unknown provider falls back safely to the first descriptor', () => {
    expect(providerDescriptor('does-not-exist' as AIProviderKind).id).toBe('ollama');
  });
});

describe('endpoint validation', () => {
  it('accepts http(s) URLs without credentials', () => {
    expect(validateBaseUrl('http://localhost:11434')).toBeNull();
    expect(validateBaseUrl('https://api.openai.com/v1')).toBeNull();
    expect(validateBaseUrl('https://example.com/v1/')).toBeNull();
  });

  it('rejects invalid, non-http and credential-bearing URLs', () => {
    expect(validateBaseUrl(null)).toMatch(/required/i);
    expect(validateBaseUrl('not a url')).toMatch(/invalid/i);
    expect(validateBaseUrl('ftp://example.com')).toMatch(/http/i);
    expect(validateBaseUrl('https://user:pass@example.com')).toMatch(/credential/i);
  });

  it('resolveBaseUrl uses the provider default when no override is given', () => {
    expect(resolveBaseUrl('ollama', null)).toBe('http://localhost:11434');
    expect(resolveBaseUrl('ollama', '  http://192.168.1.5:11434/  ')).toBe('http://192.168.1.5:11434');
  });
});

describe('credential storage — API keys never exposed', () => {
  it('stores keys only in the credential store, never in config JSON', async () => {
    const dir = await tmpDir('prov');
    try {
      const credsDir = path.join(dir, 'creds');
      const creds = new CredentialStore(credsDir, TEST_CIPHER);
      const store = new AIProviderStore(path.join(dir, 'config'), creds);
      await store.saveConfig({
        providerId: 'openai',
        baseUrl: null,
        apiKey: 'sk-test-secret-key-1234',
        model: 'gpt-4o-mini',
        refreshCapabilities: false
      });
      // Config file must not contain the key; the credential store must.
      const cfgRaw = await fsp.readFile(path.join(dir, 'config', 'ai-providers.json'), 'utf8');
      expect(cfgRaw).not.toContain('sk-test-secret-key-1234');
      expect(await creds.get('ai', 'openai')).toBe('sk-test-secret-key-1234');
      // The safe config surface exposes only a flag.
      const cfg = await store.getConfig('openai');
      expect(cfg?.apiKeySet).toBe(true);
      expect(JSON.stringify(cfg)).not.toContain('sk-test-secret-key-1234');
    } finally {
      await rmrf(dir);
    }
  });

  it('clearing the key removes it from the credential store', async () => {
    const dir = await tmpDir('prov');
    try {
      const creds = new CredentialStore(path.join(dir, 'creds'), TEST_CIPHER);
      const store = new AIProviderStore(path.join(dir, 'config'), creds);
      await store.saveConfig({ providerId: 'openai', baseUrl: null, apiKey: 'sk-test-secret-key-1234', model: 'gpt-4o-mini' });
      await store.clearKey('openai');
      expect(await creds.get('ai', 'openai')).toBeNull();
      expect((await store.getConfig('openai'))?.apiKeySet).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });

  it('rejects short API keys', async () => {
    const dir = await tmpDir('prov');
    try {
      const store = new AIProviderStore(path.join(dir, 'config'), new CredentialStore(path.join(dir, 'creds'), TEST_CIPHER));
      const res = await store.saveConfig({ providerId: 'openai', baseUrl: null, apiKey: 'short', model: 'gpt-4o-mini' });
      expect(res.ok).toBe(false);
      expect(res.error).toMatch(/at least 8/i);
    } finally {
      await rmrf(dir);
    }
  });

  it('provider configuration survives a restart (persistence)', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      {
        const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
        await store.saveConfig({ providerId: 'ollama', baseUrl: null, apiKey: '', model: 'llama3.1' });
        await store.setActive('ollama');
      }
      const store2 = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store2.getStatus();
      expect(status.activeProvider).toBe('ollama');
      expect(status.activeConfig?.model).toBe('llama3.1');
      expect(status.providers.length).toBe(1);
    } finally {
      await rmrf(dir);
    }
  });

  it('model role defaults (incl. the vision model) survive a restart', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      {
        const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
        await store.saveConfig({ providerId: 'ollama', baseUrl: null, apiKey: '', model: 'llama3.1' });
        await store.setActive('ollama');
        await store.setDefaults({ textModel: 'llama3.1', visionModel: 'llava', agentModel: 'llama3.1' });
      }
      const store2 = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store2.getStatus();
      expect(status.defaults.visionModel).toBe('llava');
      expect(status.defaults.textModel).toBe('llama3.1');
      expect(status.defaults.agentModel).toBe('llama3.1');
      // The status reports the VISION model as the candidate for vision work.
      expect(status.activeConfig?.model).toBe('llama3.1');
    } finally {
      await rmrf(dir);
    }
  });

  it('a text-only model is never reported as vision-available after restart', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      {
        const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
        await store.saveConfig({ providerId: 'ollama', baseUrl: null, apiKey: '', model: 'qwen2.5:7b' });
        await store.setActive('ollama');
        await store.setDefaults({ textModel: 'qwen2.5:7b', visionModel: 'qwen2.5:7b', agentModel: 'qwen2.5:7b' });
      }
      // Capability detection is a REAL network call; stub it as text-only.
      vi.stubGlobal('fetch', vi.fn(async (url: string) => {
        if (url.includes('/api/tags')) {
          return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (url.includes('/api/show')) {
          return new Response(JSON.stringify({ model: 'qwen2.5:7b' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        return new Response('{}', { status: 404 });
      }));
      const store2 = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store2.getStatus();
      expect(status.activeProvider).toBe('ollama');
      expect(status.visionAvailable).toBe(false);
    } finally {
      await rmrf(dir);
    }
  });
});

describe('model discovery — stubbed fetch (real parsing)', () => {
  it('discovers Ollama models from /api/tags with real capability detection', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(url).toContain('/api/tags');
      return new Response(
        JSON.stringify({
          models: [
            { name: 'llava:latest', model: 'llava', model_info: { vision: true }, capabilities: ['vision', 'tools'] },
            { name: 'qwen2.5:7b', model: 'qwen2.5' }
          ]
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }));
    const res = await listModels('ollama', 'http://localhost:11434', '');
    expect(res.ok).toBe(true);
    expect(res.models.map((m) => m.id)).toEqual(['llava:latest', 'qwen2.5:7b']);
    expect(res.models[0].capabilities.vision).toBe(true);
    expect(res.models[0].capabilities.toolCalling).toBe(true);
    expect(res.models[1].capabilities.vision).toBe(false); // never claim vision without evidence
  });

  it('maps a 401 to an honest auth failure (no key leaked)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('unauthorized', { status: 401 })));
    const res = await listModels('openai', 'https://api.openai.com/v1', 'sk-secret-key');
    expect(res.ok).toBe(false);
    expect(res.category).toBe('auth');
    expect(res.message).toMatch(/auth/i);
    expect(res.message).not.toContain('sk-secret-key');
  });

  it('maps a 404 to invalid_endpoint', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 404 })));
    const res = await listModels('openai', 'https://api.openai.com/v1', 'sk-test-key-12345678');
    expect(res.ok).toBe(false);
    expect(res.category).toBe('invalid_endpoint');
  });

  it('Ollama offline → unreachable with a clean message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw Object.assign(new Error('connect'), { cause: { code: 'ECONNREFUSED' } });
    }));
    const res = await listModels('ollama', 'http://localhost:11434', '');
    expect(res.ok).toBe(false);
    expect(res.category).toBe('unreachable');
    expect(res.message).toMatch(/not responding|running/i);
  });

  it('testConnection reports a real model with detected capabilities', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'llava:latest', model: 'llava', model_info: { vision: true } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/api/show')) {
        return new Response(JSON.stringify({ model: 'llava:latest', model_info: { vision: true }, capabilities: ['vision'] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }));
    const res = await testConnection('ollama', 'http://localhost:11434', '', null);
    expect(res.ok).toBe(true);
    expect(res.model).toBe('llava:latest');
    expect(res.capabilities?.vision).toBe(true);
    expect(res.message).toContain('Connected');
  });

  it('detectModelCapabilities never claims vision without evidence', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/api/tags')) {
        return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }));
    const caps = await detectModelCapabilities('ollama', 'http://localhost:11434', '', 'qwen2.5:7b');
    expect(caps.vision).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Regression: active-provider restoration, honest vision state and auth
// semantics (the "Gemini resets to Ollama" / "Sidebar vs Settings disagree"
// family of bugs). Persistence is real (temp dirs), capability detection is
// stubbed with REAL-shaped responses.
// ---------------------------------------------------------------------------

function cfg(partial: Partial<AIProviderConfig>): AIProviderConfig {
  return {
    providerId: 'gemini',
    name: 'Google Gemini',
    kind: 'cloud',
    baseUrl: null,
    model: null,
    apiKeySet: false,
    capabilities: { text: true, vision: false, toolCalling: false, streaming: false },
    lastTestedAt: null,
    lastError: null,
    ...partial
  };
}

function st(partial: Partial<AIProviderStatus>): AIProviderStatus {
  return {
    activeProvider: null,
    activeConfig: null,
    providers: [],
    models: [],
    discoveryAvailable: false,
    defaults: { textModel: null, visionModel: null, agentModel: null },
    visionAvailable: false,
    remoteEnabled: false,
    note: null,
    ...partial
  };
}

const GEMINI_VISION_CAPS = { text: true, vision: true, toolCalling: true, streaming: true };

/** Stub fetch: Gemini discovery that reports a real vision-capable model. */
function stubGeminiDiscovery(): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/v1beta/models')) {
      return new Response(
        JSON.stringify({ models: [{ name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }));
}

/** Stub fetch: Ollama with a text-only model (no vision evidence). */
function stubOllamaTextOnly(): void {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/api/tags')) {
      return new Response(JSON.stringify({ models: [{ name: 'qwen2.5:7b' }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.includes('/api/show')) {
      return new Response(JSON.stringify({ model: 'qwen2.5:7b' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 404 });
  }));
}

describe('active provider restoration + honest vision state (regression)', () => {
  it('a saved Gemini provider stays active after restart — Ollama is never silently selected', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      stubGeminiDiscovery();
      {
        const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
        const res = await store.saveConfig({
          providerId: 'gemini',
          baseUrl: null,
          apiKey: 'test-gemini-key-1234',
          model: 'gemini-3.6-flash',
          refreshCapabilities: true
        });
        expect(res.ok).toBe(true);
        await store.setActive('gemini');
        await store.setDefaults({ textModel: 'gemini-3.6-flash', visionModel: 'gemini-3.6-flash', agentModel: 'gemini-3.6-flash' });
      }
      // "Restart": a brand-new store over the same persisted files.
      const store2 = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store2.getStatus();
      expect(status.activeProvider).toBe('gemini');
      expect(status.activeProvider).not.toBe('ollama');
      expect(status.activeConfig?.model).toBe('gemini-3.6-flash');
      expect(status.defaults).toEqual({ textModel: 'gemini-3.6-flash', visionModel: 'gemini-3.6-flash', agentModel: 'gemini-3.6-flash' });
      expect(status.visionAvailable).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('vision resolves from PERSISTED capability evidence — a failed live probe cannot flip it', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      stubGeminiDiscovery();
      {
        const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
        await store.saveConfig({
          providerId: 'gemini',
          baseUrl: null,
          apiKey: 'test-gemini-key-1234',
          model: 'gemini-3.6-flash',
          refreshCapabilities: true
        });
        await store.setActive('gemini');
        await store.setDefaults({ textModel: 'gemini-3.6-flash', visionModel: 'gemini-3.6-flash', agentModel: 'gemini-3.6-flash' });
      }
      // The network is now DOWN: every subsequent probe fails. The persisted
      // (last-known-REAL) capabilities must still report vision correctly, and
      // the active provider must not be reset.
      vi.stubGlobal('fetch', vi.fn(async () => {
        throw new Error('network down');
      }));
      const store2 = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store2.getStatus();
      expect(status.activeProvider).toBe('gemini');
      expect(status.visionAvailable).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('changing the provider updates Vision immediately — no restart required', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      stubOllamaTextOnly();
      await store.saveConfig({ providerId: 'ollama', baseUrl: null, apiKey: '', model: 'qwen2.5:7b', refreshCapabilities: true });
      await store.setActive('ollama');
      expect((await store.getStatus()).visionAvailable).toBe(false);

      stubGeminiDiscovery();
      await store.saveConfig({ providerId: 'gemini', baseUrl: null, apiKey: 'test-gemini-key-1234', model: 'gemini-3.6-flash', refreshCapabilities: true });
      await store.setActive('gemini');
      const status = await store.getStatus();
      expect(status.activeProvider).toBe('gemini');
      expect(status.visionAvailable).toBe(true);
    } finally {
      await rmrf(dir);
    }
  });

  it('a failed connection test produces an explicit fallback reason (never silent)', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      stubGeminiDiscovery();
      const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      await store.saveConfig({ providerId: 'gemini', baseUrl: null, apiKey: 'test-gemini-key-1234', model: 'gemini-3.6-flash' });
      await store.setActive('gemini');
      // The connection now fails: the test records an honest lastError.
      vi.stubGlobal('fetch', vi.fn(async () => new Response('unauthorized', { status: 401 })));
      const t = await store.testConnectionFor('gemini', null, '');
      expect(t.ok).toBe(true); // testConnectionFor wraps the result; error lives in lastError
      const status = await store.getStatus();
      expect(status.activeConfig?.lastError).toMatch(/auth/i);
      expect(status.note).toMatch(/Gemini/);
      expect(status.note).toMatch(/unavailable/i);
      // The provider is NOT silently replaced by Ollama.
      expect(status.activeProvider).toBe('gemini');
    } finally {
      await rmrf(dir);
    }
  });

  it('remoteAuthMissing reflects the REAL auth state — the same key satisfies AI + vision', () => {
    expect(remoteAuthMissing(st({}))).toBe(false);
    expect(remoteAuthMissing(st({ activeProvider: 'ollama', activeConfig: cfg({ model: 'qwen2.5:7b' }) }))).toBe(false);
    expect(remoteAuthMissing(st({ activeProvider: 'gemini', activeConfig: cfg({ model: 'gemini-3.6-flash', apiKeySet: true }) }))).toBe(false);
    expect(remoteAuthMissing(st({ activeProvider: 'gemini', activeConfig: cfg({ model: 'gemini-3.6-flash', apiKeySet: false }) }))).toBe(true);
  });

  it('refreshAIRuntime registers ai.remote/vision.remote with the backing provider auth', async () => {
    const fakeLocal = {
      id: 'local.test',
      name: 'Test planner',
      description: 'Test',
      kind: 'local' as const,
      configured: true,
      generate: async () => ({ text: '', provider: 'local.test' }),
      plan: async () => ({ steps: [], planSummary: '', risk: 'low' }),
      buildFollowUp: () => null
    } as never;

    // Gemini configured WITH a stored key → no "Auth required" on either entry.
    await refreshAIRuntime(
      { getStatus: async () => st({
        activeProvider: 'gemini',
        activeConfig: cfg({ model: 'gemini-3.6-flash', apiKeySet: true, capabilities: GEMINI_VISION_CAPS }),
        visionAvailable: true,
        defaults: { textModel: 'gemini-3.6-flash', visionModel: 'gemini-3.6-flash', agentModel: 'gemini-3.6-flash' },
        remoteEnabled: true
      }) } as never,
      fakeLocal
    );
    expect(providerRegistry.get('ai.remote')?.requiresAuth).toBe(false);
    const vision = providerRegistry.get('vision.remote');
    expect(vision?.configured).toBe(true);
    expect(vision?.requiresAuth).toBe(false);

    // Same provider but the key was cleared → "Auth required" is honest.
    await refreshAIRuntime(
      { getStatus: async () => st({
        activeProvider: 'gemini',
        activeConfig: cfg({ model: 'gemini-3.6-flash', apiKeySet: false, capabilities: GEMINI_VISION_CAPS }),
        visionAvailable: true,
        defaults: { textModel: 'gemini-3.6-flash', visionModel: 'gemini-3.6-flash', agentModel: 'gemini-3.6-flash' },
        remoteEnabled: true
      }) } as never,
      fakeLocal
    );
    expect(providerRegistry.get('ai.remote')?.requiresAuth).toBe(true);
    expect(providerRegistry.get('vision.remote')?.requiresAuth).toBe(true);
  });

  it('an invalid persisted active config is exposed, never silently replaced', async () => {
    const dir = await tmpDir('prov');
    try {
      const cfgDir = path.join(dir, 'config');
      const credsDir = path.join(dir, 'creds');
      // Simulate a corrupted/hand-edited file: active points at a provider
      // whose config entry does not exist.
      await fsp.mkdir(cfgDir, { recursive: true });
      await fsp.writeFile(
        path.join(cfgDir, 'ai-providers.json'),
        JSON.stringify({ active: 'gemini', configs: {}, defaults: {} }),
        'utf8'
      );
      const store = new AIProviderStore(cfgDir, new CredentialStore(credsDir, TEST_CIPHER));
      const status = await store.getStatus();
      expect(status.activeProvider).toBe('gemini'); // never silently reset to Ollama
      expect(status.activeConfig).toBeNull();
      expect(status.note).toMatch(/no valid configuration/i);
    } finally {
      await rmrf(dir);
    }
  });

  it('cloud.registry is cloud STORAGE — separate from AI providers, never marked by Gemini', () => {
    const def = providerRegistry.get('cloud.registry');
    expect(def?.name).toBe('Cloud storage');
    expect(def?.kind).toBe('cloud');
    expect(def?.configured).toBe(false);
    // Configuring Gemini (an AI provider) must never enable cloud storage.
    expect(def?.unavailableReason).toMatch(/separate from AI providers/i);
  });
});

describe('chat — real request construction', () => {
  it('sends a well-formed Ollama chat request and returns the reply', async () => {
    let body: unknown = null;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toContain('/api/chat');
      body = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({ message: { content: 'Hello from the model!' } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    const { chat } = await import('../src/main/providers/aiProviderClient');
    const res = await chat('ollama', 'http://localhost:11434', '', 'qwen2.5:7b', [{ role: 'user', text: 'hi' }] as ChatMessage[]);
    expect(res.ok).toBe(true);
    expect(res.text).toBe('Hello from the model!');
    const b = body as { model: string; messages: unknown[] };
    expect(b.model).toBe('qwen2.5:7b');
    expect(b.messages).toHaveLength(1);
  });
});
