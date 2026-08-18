// ---------------------------------------------------------------------------
// AI Provider / Model configuration — shared contract.
//
// These types cross the IPC boundary. API keys NEVER appear in any type here:
// the renderer only ever receives safe metadata (apiKeySet flags and detected
// capability booleans). Credentials live exclusively in the main process.
// ---------------------------------------------------------------------------

export type AIProviderKind = 'ollama' | 'openai' | 'openai_compatible' | 'gemini' | 'anthropic' | 'openrouter';

/** What a model genuinely supports, derived from REAL provider metadata where
 *  the provider exposes it (Ollama /api/show, OpenRouter /models metadata) or
 *  from the documented API contract of the provider family otherwise. Never
 *  guessed from a model name. */
export interface AIModelCapabilities {
  /** Text generation. True for every chat-capable model. */
  text: boolean;
  /** Image input. Only true when real metadata or the API contract says so. */
  vision: boolean;
  /** Tool/function calling support on the provider API. */
  toolCalling: boolean;
  /** Streaming support on the provider API. */
  streaming: boolean;
}

/** A model discovered from a REAL provider endpoint (or entered manually). */
export interface AIModelInfo {
  id: string;
  /** Optional display name from the provider. */
  name?: string;
  capabilities: AIModelCapabilities;
}

/** Connection mode for a provider. */
export type AIConnectionMode = 'local' | 'cloud';

/** Safe, key-free provider configuration sent to the renderer. */
export interface AIProviderConfig {
  providerId: AIProviderKind;
  name: string;
  kind: AIConnectionMode;
  /** Base URL without trailing slash. Null = provider default. */
  baseUrl: string | null;
  /** Selected model id (may be manually entered). */
  model: string | null;
  /** True when the main process holds an API key for this provider. */
  apiKeySet: boolean;
  /** Last detected capabilities of the selected model. */
  capabilities: AIModelCapabilities;
  /** Timestamp of the last successful connection test. */
  lastTestedAt: number | null;
  /** Honest failure message from the last test (already redacted). */
  lastError: string | null;
}

/** Provider defaults (which model powers which role). */
export interface AIProviderDefaults {
  textModel: string | null;
  visionModel: string | null;
  agentModel: string | null;
}

/** Safe status snapshot for the Settings UI, the Agent and the Vision panel. */
export interface AIProviderStatus {
  /** Active provider id, or null when only the local heuristic planner is used. */
  activeProvider: AIProviderKind | null;
  /** Config of the active provider (never contains secrets). */
  activeConfig: AIProviderConfig | null;
  /** All configured providers (safe metadata). */
  providers: AIProviderConfig[];
  /** Discovered models of the ACTIVE provider (safe ids + real capabilities). */
  models: AIModelInfo[];
  /** True when model discovery is available for the active provider. */
  discoveryAvailable: boolean;
  defaults: AIProviderDefaults;
  /** True when the active vision model is genuinely vision-capable. */
  visionAvailable: boolean;
  /** True when a remote provider is configured and selected as active. */
  remoteEnabled: boolean;
  /** Honest message when something is not configured. */
  note: string | null;
}

/** Result of a REAL connection test. */
export interface AIConnectionTestResult {
  ok: boolean;
  provider: AIProviderKind;
  /** Detected/selected model when the test succeeded. */
  model: string | null;
  /** Real capabilities when the test succeeded. */
  capabilities: AIModelCapabilities | null;
  /** Honest failure category. */
  errorCategory: 'auth' | 'unreachable' | 'invalid_endpoint' | 'timeout' | 'model_unavailable' | 'unsupported' | 'other' | null;
  /** Redacted human message. */
  message: string;
}

/** Input used to save/update a provider configuration. */
export interface AIProviderSaveInput {
  providerId: AIProviderKind;
  /** Base URL override (null = provider default). Validated in main. */
  baseUrl: string | null;
  /** New API key to store (empty string = leave unchanged). */
  apiKey: string;
  /** Selected model id (empty = keep last). */
  model: string | null;
  /** True when the user explicitly wants a capability refresh now. */
  refreshCapabilities?: boolean;
}

// ---------------------------------------------------------------------------
// Honest Vision status derivation (pure — unit-testable, renderer-agnostic).
// ---------------------------------------------------------------------------

/**
 * The real Vision state, derived ONLY from the provider status produced by the
 * main process. Never infers vision from the mere fact that a provider is
 * configured — a text-only model stays text-only.
 */
export type VisionAvailability =
  | 'not_configured' // no provider configured
  | 'text_only' // provider configured but selected model does not support images
  | 'available' // provider + genuinely vision-capable model
  | 'unavailable'; // provider configured but connection/model discovery failed

/** Human label + short reason for a VisionAvailability state. */
export function visionAvailabilityLabel(state: VisionAvailability): { label: string; detail: string } {
  switch (state) {
    case 'available':
      return { label: 'Available · Configured', detail: 'The active model supports image input.' };
    case 'text_only':
      return { label: 'Model does not support vision', detail: 'The selected model is text-only. Choose a vision-capable model in Default Models.' };
    case 'unavailable':
      return { label: 'Unavailable', detail: 'The provider connection or model discovery failed.' };
    default:
      return { label: 'Not configured', detail: 'No AI provider is configured — connect one in Settings to enable vision.' };
  }
}

/**
 * Derive the honest Vision availability from a real AIProviderStatus.
 *
 * Order matters:
 *  1. no active provider                                  → not_configured
 *  2. active provider, but the last connection test failed → unavailable
 *  3. active provider + vision-capable model              → available
 *  4. active provider, model exists but text-only         → text_only
 *  5. active provider, no model selected yet              → not_configured
 * A successful text-only connection NEVER enables vision.
 */
export function visionAvailabilityFrom(status: AIProviderStatus | null): VisionAvailability {
  if (!status?.activeProvider) return 'not_configured';
  const cfg = status.activeConfig;
  if (cfg?.lastError) return 'unavailable';
  if (status.visionAvailable) return 'available';
  if (cfg?.model) return 'text_only';
  return 'not_configured';
}
