import { promises as fsp } from 'node:fs';
import type { AgentContext, AgentPlanStep, AgentRequest, ToolResult, VisionCapability, VisionInput, VisionResult } from '../../shared/agentTypes';
import type { LLMGenerateOptions, LLMProvider, LLMResult, PlannedResponse } from '../agent/llmProvider';
import { NoVisionProvider, visionRegistry, type VisionProvider } from '../agent/vision';
import { providerRegistry } from './registry';
import { providerDescriptor } from './aiProviderClient';
import type { AIProviderStore } from './aiProviderStore';
import type { AIProviderKind, AIProviderStatus } from '../../shared/providerTypes';

// ---------------------------------------------------------------------------
// AI Runtime.
//
// Bridges the configured provider into the EXISTING agent abstraction (no
// second AI system):
//   * RemoteLLMProvider implements LLMProvider — real generative text via the
//     configured model; planning stays deterministic (built-in rules) so a
//     remote model can never emit unsafe free-form tool plans.
//   * When the configured vision model is genuinely vision-capable, a
//     RemoteVisionProvider is registered into the existing vision registry, so
//     agentVisionStatus()/Settings report the real ready state.
// ---------------------------------------------------------------------------

export class RemoteLLMProvider implements LLMProvider {
  readonly kind = 'remote' as const;
  readonly configured = true;

  constructor(
    private readonly local: LLMProvider,
    private readonly store: AIProviderStore,
    private readonly providerId: AIProviderKind,
    private readonly model: string | null
  ) {}

  get id(): string {
    return `remote.${this.providerId}`;
  }

  get name(): string {
    const desc = providerDescriptor(this.providerId);
    return `${desc.name}${this.model ? ` · ${this.model}` : ''}`;
  }

  get description(): string {
    return `Generative text through the configured ${providerDescriptor(this.providerId).name} provider. Planning remains deterministic (built-in rules) so filesystem mutations are always typed, safe and confirmable.`;
  }

  async generate(prompt: string, _opts?: LLMGenerateOptions): Promise<LLMResult> {
    const res = await this.store.generateText(this.model, [{ role: 'user', text: prompt }]);
    if (!res.ok || res.text === undefined) {
      throw new Error(res.message ?? 'The configured AI provider could not generate a response.');
    }
    return { text: res.text, provider: this.id, usage: { promptTokens: undefined, completionTokens: undefined } };
  }

  plan(request: AgentRequest, context: AgentContext): Promise<PlannedResponse> {
    // Deterministic real planning — never free-form model output.
    return this.local.plan(request, context);
  }

  buildFollowUp(step: AgentPlanStep, result: ToolResult): Promise<AgentPlanStep[] | null> | AgentPlanStep[] | null {
    return this.local.buildFollowUp(step, result);
  }
}

// ---------------------------------------------------------------------------
// Remote vision provider — REAL image analysis through the configured model.
// ---------------------------------------------------------------------------

export class RemoteVisionProvider implements VisionProvider {
  readonly configured = true;
  readonly capabilities: VisionCapability[] = ['image', 'screenshot'];

  constructor(
    private readonly store: AIProviderStore,
    private readonly providerId: AIProviderKind,
    private readonly model: string
  ) {}

  get id(): string {
    return `remote.${this.providerId}`;
  }

  get name(): string {
    return `${providerDescriptor(this.providerId).name} vision`;
  }

  async analyze(input: VisionInput): Promise<VisionResult> {
    try {
      // This provider can analyze images; folder visualizations and UI state
      // are reported honestly as unsupported rather than half-fabricated.
      if (input.type === 'folder_visualization' || input.type === 'ui_state') {
        return {
          available: true,
          configured: true,
          status: 'unavailable',
          provider: this.id,
          capabilities: this.capabilities,
          error: 'This provider supports image analysis only.'
        };
      }
      let imageDataUrl: string | null = null;
      if (input.type === 'file_preview' || input.type === 'screenshot') {
        const data = (input.data ?? {}) as { path?: unknown; dataUrl?: unknown };
        if (typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:')) {
          imageDataUrl = data.dataUrl;
        } else if (typeof data.path === 'string' && data.path.length > 0) {
          const raw = await fsp.readFile(data.path);
          const ext = data.path.split('.').pop()?.toLowerCase() ?? 'png';
          const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : 'image/png';
          imageDataUrl = `data:${mime};base64,${raw.toString('base64')}`;
        }
      }
      const res = await this.store.generateText(this.model, [
        { role: 'user', text: 'Describe what you see in this image concisely and factually.', ...(imageDataUrl ? { imageDataUrl } : {}) }
      ]);
      if (!res.ok || res.text === undefined) {
        return {
          available: true,
          configured: true,
          status: 'error',
          provider: this.id,
          capabilities: this.capabilities,
          error: res.message ?? 'Vision analysis failed.'
        };
      }
      return {
        available: true,
        configured: true,
        status: 'ready',
        provider: this.id,
        capabilities: this.capabilities,
        observations: [{ area: 'image', summary: res.text, details: {}, confidence: 1 }]
      };
    } catch (err) {
      return {
        available: true,
        configured: true,
        status: 'error',
        provider: this.id,
        capabilities: this.capabilities,
        error: err instanceof Error ? err.message : 'Vision analysis failed.'
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Runtime refresh — call after any provider configuration change.
// ---------------------------------------------------------------------------

/**
 * True when the ACTIVE provider genuinely needs authentication that has NOT yet
 * been satisfied. Ollama never needs a key; a cloud provider with a stored key
 * is authenticated. This is the ONE auth source for the ai.remote and
 * vision.remote registry entries — vision is backed by the same provider, so
 * the same Gemini API key satisfies both (no duplicate parallel auth state).
 */
export function remoteAuthMissing(status: AIProviderStatus): boolean {
  const id = status.activeProvider;
  if (!id) return false;
  if (!providerDescriptor(id).requiresKey) return false;
  return !(status.activeConfig?.apiKeySet === true);
}

export async function refreshAIRuntime(
  store: AIProviderStore,
  localProvider: LLMProvider
): Promise<{ activeProvider: LLMProvider; visionAvailable: boolean }> {
  const status = await store.getStatus();
  const activeId = status.activeProvider;

  // Sync the provider registry declarations (honest state).
  const authMissing = remoteAuthMissing(status);
  const aiDesc = providerRegistry.get('ai.remote');
  const aiDef = {
    id: 'ai.remote',
    name: activeId ? `${providerDescriptor(activeId).name} (remote)` : 'Remote AI provider',
    kind: 'ai' as const,
    capabilities: ['search' as const, 'read' as const, 'stream' as const],
    configured: Boolean(activeId),
    unavailableReason: activeId ? undefined : 'No remote AI provider is configured — the local heuristic planner is active.',
    read: true,
    write: false,
    requiresAuth: authMissing,
    meta: activeId ? { provider: activeId, model: status.activeConfig?.model ?? '' } : undefined
  };
  if (aiDesc) providerRegistry.update(aiDef);
  else providerRegistry.register(aiDef);

  // Vision: register a real provider only when the configured VISION model
  // (explicit Default Vision Model, falling back to the active model) genuinely
  // supports images; otherwise restore the honest no-provider state. Using the
  // wrong model here would claim vision while sending images to a text-only
  // model.
  const visionModel = status.defaults?.visionModel ?? status.activeConfig?.model ?? null;
  if (activeId && visionModel && status.visionAvailable) {
    visionRegistry.register(new RemoteVisionProvider(store, activeId, visionModel));
  } else {
    visionRegistry.register(new NoVisionProvider());
  }
  // Keep the shared registry's vision entry in sync with the vision registry.
  const visionDesc = providerRegistry.get('vision.remote');
  const visionDef = {
    id: 'vision.remote',
    name: status.visionAvailable ? 'Remote vision model' : 'Vision (no provider)',
    kind: 'vision' as const,
    capabilities: ['read' as const],
    configured: status.visionAvailable,
    unavailableReason: status.visionAvailable
      ? undefined
      : activeId
        ? 'The selected model does not support vision.'
        : 'No vision-capable provider is configured.',
    read: true,
    write: false,
    // Vision is backed by the SAME active provider — its API key satisfies
    // this capability too. No parallel/duplicate auth state.
    requiresAuth: authMissing
  };
  if (visionDesc) providerRegistry.update(visionDef);
  else providerRegistry.register(visionDef);

  const activeProvider: LLMProvider = activeId && status.activeConfig
    ? new RemoteLLMProvider(localProvider, store, activeId, status.activeConfig.model)
    : localProvider;

  return { activeProvider, visionAvailable: status.visionAvailable };
}

/**
 * Development-only startup diagnostics (never logs keys or secrets — only safe
 * flags: provider id, model ids, capability booleans, key presence).
 */
export function logAIProviderStartup(status: AIProviderStatus): void {
  const active = status.activeProvider;
  const keyOk = active ? status.activeConfig?.apiKeySet === true || !providerDescriptor(active).requiresKey : false;
  console.log('[afm] AI provider startup:');
  console.log(`  saved provider: ${active ?? 'none'}`);
  console.log(`  restored provider: ${active ? providerDescriptor(active).name : 'none'}`);
  console.log(`  text model: ${status.defaults?.textModel ?? 'none'}`);
  console.log(`  vision model: ${status.defaults?.visionModel ?? 'none'}`);
  console.log(`  agent model: ${status.defaults?.agentModel ?? 'none'}`);
  console.log(`  vision capability: ${status.visionAvailable ? 'available' : 'unavailable'}`);
  console.log(`  authentication: ${active ? (keyOk ? 'valid' : 'missing') : 'n/a'}`);
  if (status.note) console.log(`  note: ${status.note}`);
}
