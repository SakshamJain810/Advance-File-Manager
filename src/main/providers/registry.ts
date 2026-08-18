// ---------------------------------------------------------------------------
// Phase 18 — provider registry.
//
// One registry for every capability provider (filesystem, Windows integration,
// search, AI, vision, cloud, network, share, automation). A provider DECLARES
// what it can do (capabilities, read/write, auth, configured) and the rest of
// AFM-X consumes it through that declaration — a new provider never requires
// rewriting Explorer, the Agent or the core UI. Capabilities are always real:
// a provider that is not configured reports `configured: false` and the UI
// shows the honest state instead of pretending it works.
// ---------------------------------------------------------------------------

export type ProviderKind =
  | 'filesystem'
  | 'windows'
  | 'search'
  | 'ai'
  | 'vision'
  | 'cloud'
  | 'network'
  | 'share'
  | 'automation'
  | 'content';

/** Operations a provider can support. Each maps to a REAL underlying API. */
export type ProviderCapability =
  | 'list'
  | 'search'
  | 'open'
  | 'copy'
  | 'move'
  | 'rename'
  | 'delete'
  | 'share'
  | 'stream'
  | 'hash'
  | 'preview'
  | 'read'
  | 'write';

export interface ProviderDefinition {
  /** Stable unique id, eg "cloud.onedrive" or "filesystem.local". */
  id: string;
  name: string;
  kind: ProviderKind;
  /** Operations this provider really supports. */
  capabilities: ProviderCapability[];
  /** True when credentials / backend are actually available right now. */
  configured: boolean;
  /** Honest reason when not configured (never blank). */
  unavailableReason?: string;
  /** True for providers that can read data. */
  read: boolean;
  /** True for providers that can mutate data. */
  write: boolean;
  /** True when the provider needs authentication that has NOT yet been
   *  satisfied (tokens stay in main). Providers that are configured with a
   *  stored key, or that never need a key, report false. */
  requiresAuth?: boolean;
  /** Free-form metadata (eg base path for cloud). */
  meta?: Record<string, string>;
}

export class ProviderRegistry {
  private providers = new Map<string, ProviderDefinition>();

  /**
   * Register a provider. Returns false (and keeps the FIRST registration)
   * when the id already exists — duplicate ids are rejected so a stale or
   * conflicting declaration can never silently replace a real provider.
   */
  register(def: ProviderDefinition): boolean {
    if (this.providers.has(def.id)) return false;
    this.providers.set(def.id, def);
    return true;
  }

  /**
   * Update an existing provider's declaration (state changes over time — a
   * provider may become configured). Unknown ids fail safely (no-op).
   */
  update(def: ProviderDefinition): boolean {
    if (!this.providers.has(def.id)) return false;
    this.providers.set(def.id, def);
    return true;
  }

  get(id: string): ProviderDefinition | undefined {
    return this.providers.get(id);
  }

  list(): ProviderDefinition[] {
    return [...this.providers.values()].sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  }

  listByKind(kind: ProviderKind): ProviderDefinition[] {
    return this.list().filter((p) => p.kind === kind);
  }

  /** True when at least one provider of a kind is configured. */
  isKindAvailable(kind: ProviderKind): boolean {
    return this.listByKind(kind).some((p) => p.configured);
  }

  /** Providers that support a given operation. */
  withCapability(cap: ProviderCapability): ProviderDefinition[] {
    return this.list().filter((p) => p.capabilities.includes(cap));
  }

  remove(id: string): boolean {
    return this.providers.delete(id);
  }

  count(): number {
    return this.providers.size;
  }
}

export const providerRegistry = new ProviderRegistry();

/**
 * A minimal internal test provider used to validate registration and discovery
 * (per Phase 18 requirements). It is real — it reads filesystem files — but is
 * only a demonstration provider, not a third-party integration.
 */
export function registerInternalProviders(): void {
  // Filesystem (local) — the core provider, always available on Windows.
  providerRegistry.register({
    id: 'filesystem.local',
    name: 'Local filesystem',
    kind: 'filesystem',
    capabilities: ['list', 'search', 'open', 'copy', 'move', 'rename', 'delete', 'stream', 'hash', 'preview', 'read', 'write'],
    configured: true,
    read: true,
    write: true
  });

  // Windows integration (shortcuts, Open With, Recycle Bin, SendTo, drives).
  providerRegistry.register({
    id: 'windows.integration',
    name: 'Windows integration',
    kind: 'windows',
    capabilities: ['open', 'share', 'search'],
    configured: true,
    read: true,
    write: true,
    meta: { platform: 'win32' }
  });

  // Local search (filename/metadata) — always available.
  providerRegistry.register({
    id: 'search.local',
    name: 'Local search',
    kind: 'search',
    capabilities: ['search'],
    configured: true,
    read: true,
    write: false
  });

  // Content search (Phase 8) — local text index.
  providerRegistry.register({
    id: 'content.local',
    name: 'Content search (local index)',
    kind: 'content',
    capabilities: ['search', 'read'],
    configured: true,
    read: true,
    write: false,
    meta: { format: 'txt, md, json, csv, code, docx, pptx, xlsx, pdf' }
  });

  // AI planning — the local heuristic provider (deterministic, always on).
  providerRegistry.register({
    id: 'ai.local',
    name: 'Local heuristic planner',
    kind: 'ai',
    capabilities: ['search', 'read'],
    configured: true,
    read: true,
    write: false,
    meta: { mode: 'deterministic' }
  });

  // Vision — abstracted; configured only when a vision provider is registered.
  providerRegistry.register({
    id: 'vision.none',
    name: 'Vision (no provider)',
    kind: 'vision',
    capabilities: ['read'],
    configured: false,
    unavailableReason: 'Vision provider not configured. Visual AI analysis requires a vision-capable provider in a future phase.',
    read: true,
    write: false
  });

  // Share / Send To — unified Windows destinations (Phase 5.2).
  providerRegistry.register({
    id: 'share.windows',
    name: 'Windows Share / Send To',
    kind: 'share',
    capabilities: ['share'],
    configured: true,
    read: true,
    write: true,
    meta: { destinations: 'SendTo folder, shell folders, drives, UWP share targets, native share sheet' }
  });

  // Network — real SMB network location discovery.
  providerRegistry.register({
    id: 'network.windows',
    name: 'Windows network locations',
    kind: 'network',
    capabilities: ['list', 'open'],
    configured: true,
    read: true,
    write: false
  });

  // Cloud STORAGE — architecture placeholder. Honest: no storage provider is
  // configured, so every cloud operation reports NOT CONFIGURED rather than
  // faking success. This is deliberately SEPARATE from AI providers: configuring
  // Google Gemini above enables AI/vision, never cloud file storage.
  providerRegistry.register({
    id: 'cloud.registry',
    name: 'Cloud storage',
    kind: 'cloud',
    capabilities: ['list', 'search', 'copy', 'move'],
    configured: false,
    unavailableReason:
      'No cloud storage provider (OneDrive, Google Drive, Dropbox) is configured. This capability is separate from AI providers — configuring an AI provider does not enable cloud storage. Credentials are never stored in the renderer.',
    requiresAuth: true,
    read: true,
    write: false
  });

  // Automation — registry entry; the engine itself is Phase 14.
  providerRegistry.register({
    id: 'automation.local',
    name: 'Automation engine',
    kind: 'automation',
    capabilities: ['read'],
    configured: true,
    read: true,
    write: false
  });
}

// A dedicated internal test provider — validates that arbitrary providers can
// register and be discovered without touching the core UI.
export function registerTestProvider(): void {
  providerRegistry.register({
    id: 'test.internal',
    name: 'Internal test provider',
    kind: 'filesystem',
    capabilities: ['read'],
    configured: true,
    read: true,
    write: false,
    meta: { note: 'Validation provider for registration/discovery.' }
  });
}

registerInternalProviders();
