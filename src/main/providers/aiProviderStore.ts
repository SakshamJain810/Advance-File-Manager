import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import type { OperationResult } from '../../shared/types';
import type {
  AIProviderConfig,
  AIProviderDefaults,
  AIProviderKind,
  AIProviderSaveInput,
  AIProviderStatus,
  AIConnectionTestResult,
  AIModelCapabilities,
  AIModelInfo
} from '../../shared/providerTypes';
import { ok } from '../fileOps';
import { CredentialStore } from '../credentialStore';
import {
  PROVIDER_DESCRIPTORS,
  chat,
  detectModelCapabilities,
  listModels,
  providerDescriptor,
  testConnection,
  validateBaseUrl
} from './aiProviderClient';

// ---------------------------------------------------------------------------
// AI Provider configuration store.
//
// Non-secret configuration (base URL, selected model, detected capabilities)
// lives in a plain JSON file under userData. API keys NEVER go there — they
// are stored only in the OS-backed CredentialStore (safeStorage/DPAPI). The
// renderer only ever receives `apiKeySet: true` flags; the raw key is never
// returned across IPC.
// ---------------------------------------------------------------------------

const DEFAULT_CAPS: AIModelCapabilities = { text: true, vision: false, toolCalling: false, streaming: false };
const EMPTY_DEFAULTS: AIProviderDefaults = { textModel: null, visionModel: null, agentModel: null };

interface PersistedConfig {
  providerId: AIProviderKind;
  name: string;
  kind: 'local' | 'cloud';
  baseUrl: string | null;
  model: string | null;
  apiKeySet: boolean;
  capabilities: AIModelCapabilities;
  lastTestedAt: number | null;
  lastError: string | null;
}

interface PersistedState {
  active: AIProviderKind | null;
  configs: Record<string, PersistedConfig>;
  defaults: AIProviderDefaults;
}

function emptyState(): PersistedState {
  return { active: null, configs: {}, defaults: { ...EMPTY_DEFAULTS } };
}

export class AIProviderStore {
  private state: PersistedState | null = null;
  private readonly file: string;

  constructor(
    private readonly baseDir: string,
    private readonly credentials: CredentialStore
  ) {
    this.file = path.join(baseDir, 'ai-providers.json');
  }

  private async load(): Promise<PersistedState> {
    if (this.state) return this.state;
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      this.state = {
        active: parsed.active ?? null,
        configs: parsed.configs ?? {},
        defaults: { ...EMPTY_DEFAULTS, ...(parsed.defaults ?? {}) }
      };
    } catch {
      this.state = emptyState();
    }
    return this.state;
  }

  private async save(): Promise<void> {
    if (!this.state) return;
    await fsp.mkdir(this.baseDir, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    await fsp.rename(tmp, this.file);
  }

  private safeConfig(p: PersistedConfig): AIProviderConfig {
    return {
      providerId: p.providerId,
      name: p.name,
      kind: p.kind,
      baseUrl: p.baseUrl,
      model: p.model,
      apiKeySet: p.apiKeySet,
      capabilities: { ...p.capabilities },
      lastTestedAt: p.lastTestedAt,
      lastError: p.lastError
    };
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  async listConfigs(): Promise<AIProviderConfig[]> {
    const s = await this.load();
    return Object.values(s.configs).map((c) => this.safeConfig(c));
  }

  async getConfig(id: AIProviderKind): Promise<AIProviderConfig | null> {
    const s = await this.load();
    const c = s.configs[id];
    return c ? this.safeConfig(c) : null;
  }

  /** Read the stored API key (main process only — never exposed to IPC). */
  async getApiKey(id: AIProviderKind): Promise<string | null> {
    return this.credentials.get('ai', id);
  }

  async saveConfig(input: AIProviderSaveInput): Promise<OperationResult<AIProviderConfig>> {
    if (!PROVIDER_DESCRIPTORS.some((d) => d.id === input.providerId)) {
      return { ok: false, error: 'Unknown provider.' };
    }
    const desc = providerDescriptor(input.providerId);
    if (typeof input.apiKey !== 'string' || (input.apiKey.length > 0 && input.apiKey.length < 8)) {
      return { ok: false, error: 'API keys must be at least 8 characters.' };
    }
    const baseUrl = input.baseUrl ? input.baseUrl.trim().replace(/\/+$/, '') : desc.defaultBaseUrl;
    const urlInvalid = validateBaseUrl(baseUrl);
    if (urlInvalid) return { ok: false, error: urlInvalid };

    const s = await this.load();
    const existing = s.configs[input.providerId] ?? {
      providerId: input.providerId,
      name: desc.name,
      kind: desc.kind,
      baseUrl: null,
      model: null,
      apiKeySet: false,
      capabilities: { ...DEFAULT_CAPS },
      lastTestedAt: null,
      lastError: null
    };
    existing.baseUrl = baseUrl;
    if (input.model && input.model.trim()) existing.model = input.model.trim();
    if (input.apiKey) {
      const setRes = await this.credentials.set('ai', input.providerId, input.apiKey);
      if (!setRes.ok) return { ok: false, error: setRes.error };
      existing.apiKeySet = true;
    }
    if (input.refreshCapabilities && existing.model) {
      const caps = await this.detectCapabilities(input.providerId, existing.model);
      existing.capabilities = caps;
    }
    s.configs[input.providerId] = existing;
    await this.save();
    return ok(this.safeConfig(existing));
  }

  async setActive(id: AIProviderKind | null): Promise<void> {
    const s = await this.load();
    if (id !== null && !s.configs[id]) return;
    s.active = id;
    await this.save();
  }

  async setDefaults(defaults: AIProviderDefaults): Promise<void> {
    const s = await this.load();
    s.defaults = {
      textModel: defaults.textModel && typeof defaults.textModel === 'string' ? defaults.textModel : null,
      visionModel: defaults.visionModel && typeof defaults.visionModel === 'string' ? defaults.visionModel : null,
      agentModel: defaults.agentModel && typeof defaults.agentModel === 'string' ? defaults.agentModel : null
    };
    await this.save();
  }

  async clearKey(id: AIProviderKind): Promise<void> {
    const s = await this.load();
    const c = s.configs[id];
    if (!c) return;
    await this.credentials.delete('ai', id);
    c.apiKeySet = false;
    await this.save();
  }

  async deleteConfig(id: AIProviderKind): Promise<void> {
    const s = await this.load();
    delete s.configs[id];
    await this.credentials.delete('ai', id);
    if (s.active === id) s.active = null;
    await this.save();
  }

  // -------------------------------------------------------------------------
  // Live operations (real network calls)
  // -------------------------------------------------------------------------

  async listModelsFor(id: AIProviderKind, baseUrlOverride: string | null): Promise<OperationResult<AIModelInfo[]>> {
    const s = await this.load();
    const cfg = s.configs[id];
    const apiKey = (await this.getApiKey(id)) ?? '';
    const baseUrl = baseUrlOverride ?? cfg?.baseUrl ?? null;
    const res = await listModels(id, baseUrl, apiKey);
    if (!res.ok) return { ok: false, error: res.message };
    return ok(res.models);
  }

  async testConnectionFor(id: AIProviderKind, baseUrlOverride: string | null, apiKeyOverride: string): Promise<OperationResult<AIConnectionTestResult>> {
    const s = await this.load();
    const cfg = s.configs[id];
    const apiKey = apiKeyOverride && apiKeyOverride.length > 0 ? apiKeyOverride : (await this.getApiKey(id)) ?? '';
    const baseUrl = baseUrlOverride ?? cfg?.baseUrl ?? null;
    const result = await testConnection(id, baseUrl, apiKey, cfg?.model ?? null);
    if (result.ok) {
      const c = s.configs[id];
      if (c) {
        c.lastTestedAt = Date.now();
        c.lastError = null;
        if (result.model) c.model = result.model;
        c.capabilities = result.capabilities ?? c.capabilities;
        if (apiKeyOverride && apiKeyOverride.length > 0) {
          await this.credentials.set('ai', id, apiKeyOverride);
          c.apiKeySet = true;
        }
        await this.save();
      }
    } else if (cfg) {
      cfg.lastTestedAt = Date.now();
      cfg.lastError = result.message;
      await this.save();
    }
    return ok(result);
  }

  async detectCapabilities(id: AIProviderKind, model: string): Promise<AIModelCapabilities> {
    const cfg = (await this.getConfig(id)) ?? null;
    const apiKey = (await this.getApiKey(id)) ?? '';
    return detectModelCapabilities(id, cfg?.baseUrl ?? null, apiKey, model);
  }

  // -------------------------------------------------------------------------
  // Status (safe, key-free)
  // -------------------------------------------------------------------------

  async getStatus(): Promise<AIProviderStatus> {
    const s = await this.load();
    const activeId = s.active;
    const activeConfig = activeId ? s.configs[activeId] : undefined;
    const providers = Object.values(s.configs).map((c) => this.safeConfig(c));
    let models: AIModelInfo[] = [];
    let discoveryAvailable = false;
    if (activeId) {
      const desc = providerDescriptor(activeId);
      discoveryAvailable = desc.discoveryAvailable;
      if (discoveryAvailable) {
        const res = await this.listModelsFor(activeId, null);
        if (res.ok && res.data) models = res.data;
      }
    }
    const visionModel = s.defaults.visionModel ?? activeConfig?.model ?? null;
    let visionAvailable = false;
    if (activeId && visionModel) {
      if (activeConfig && visionModel.toLowerCase() === (activeConfig.model ?? '').toLowerCase()) {
        // The vision model IS the active model — use its PERSISTED capabilities
        // (the last-known-REAL detection result from a test/discovery). No live
        // network probe on every status read: Settings, Sidebar and Copilot all
        // see the SAME state instantly, and a failed probe can never flip a
        // genuinely vision-capable model to text-only at startup.
        visionAvailable = activeConfig.capabilities.vision === true;
      } else {
        // Distinct vision model with no persisted evidence yet — best-effort
        // live probe only for this model.
        const caps = await this.detectCapabilities(activeId, visionModel).catch(() => null);
        visionAvailable = caps?.vision === true;
      }
    }
    const note = !activeId
      ? 'No remote provider is active. AFM-X plans filesystem operations with its built-in deterministic planner; configure a provider to enable generative AI and vision.'
      : !activeConfig
        ? 'The saved active provider has no valid configuration — using the local heuristic planner until it is reconfigured.'
        : activeConfig.lastError
          ? `${activeConfig.name} unavailable — the last connection test failed (${activeConfig.lastError}). Using the local heuristic planner until the connection is restored.`
          : null;
    return {
      activeProvider: activeId,
      activeConfig: activeConfig ? this.safeConfig(activeConfig) : null,
      providers,
      models,
      discoveryAvailable,
      defaults: { ...s.defaults },
      visionAvailable,
      remoteEnabled: Boolean(activeId),
      note
    };
  }

  async generateText(
    model: string | null,
    messages: { role: 'user' | 'assistant' | 'system'; text: string; imageDataUrl?: string }[]
  ): Promise<{ ok: boolean; text?: string; message?: string }> {
    const s = await this.load();
    const activeId = s.active;
    if (!activeId) return { ok: false, message: 'No AI provider is configured.' };
    const cfg = s.configs[activeId];
    if (!cfg) return { ok: false, message: 'The active provider has no configuration.' };
    const apiKey = (await this.getApiKey(activeId)) ?? '';
    const useModel = model ?? cfg.model;
    if (!useModel) return { ok: false, message: 'No model is selected for the active provider.' };
    const res = await chat(activeId, cfg.baseUrl, apiKey, useModel, messages.map((m) => ({
      role: m.role,
      text: m.text,
      imageDataUrl: m.imageDataUrl
    })));
    if (!res.ok) return { ok: false, message: res.message };
    return { ok: true, text: res.text ?? '' };
  }
}

// ---------------------------------------------------------------------------
// Singleton (lazy — never touches Electron at import time).
// ---------------------------------------------------------------------------

let singleton: AIProviderStore | null = null;

export function getAIProviderStore(): AIProviderStore | null {
  if (singleton) return singleton;
  try {
    const { app } = require('electron') as typeof import('electron');
    const userData = app.getPath('userData');
    singleton = new AIProviderStore(userData, new CredentialStore(`${userData}\\secure`));
  } catch {
    singleton = null;
  }
  return singleton;
}

export function resetAIProviderStoreSingleton(): void {
  singleton = null;
}
