import type {
  AIConnectionMode,
  AIConnectionTestResult,
  AIProviderKind,
  AIModelCapabilities,
  AIModelInfo
} from '../../shared/providerTypes';

// ---------------------------------------------------------------------------
// AI Provider clients — REAL HTTP connectivity only.
//
// Each provider family implements the same three operations:
//   * listModels()   — real model discovery where the provider exposes it.
//   * detectModel()  — REAL capability detection for a specific model
//                      (Ollama /api/show, OpenRouter metadata, API contract).
//   * chat()         — real chat completion for text (and image where the
//                      model is genuinely vision-capable).
//
// API keys are used only in Authorization headers / query params and are
// NEVER included in returned error messages or logs.
// ---------------------------------------------------------------------------

export interface ProviderDescriptor {
  id: AIProviderKind;
  name: string;
  kind: AIConnectionMode;
  /** Default base URL (no trailing slash); null = user must provide. */
  defaultBaseUrl: string | null;
  /** True when the provider exposes a real model-list endpoint. */
  discoveryAvailable: boolean;
  /** True when an API key is required. */
  requiresKey: boolean;
}

export const PROVIDER_DESCRIPTORS: ProviderDescriptor[] = [
  { id: 'ollama', name: 'Ollama', kind: 'local', defaultBaseUrl: 'http://localhost:11434', discoveryAvailable: true, requiresKey: false },
  { id: 'openai', name: 'OpenAI', kind: 'cloud', defaultBaseUrl: 'https://api.openai.com/v1', discoveryAvailable: true, requiresKey: true },
  { id: 'openai_compatible', name: 'OpenAI-compatible', kind: 'cloud', defaultBaseUrl: null, discoveryAvailable: true, requiresKey: false },
  { id: 'gemini', name: 'Google Gemini', kind: 'cloud', defaultBaseUrl: 'https://generativelanguage.googleapis.com', discoveryAvailable: true, requiresKey: true },
  { id: 'anthropic', name: 'Anthropic Claude', kind: 'cloud', defaultBaseUrl: 'https://api.anthropic.com', discoveryAvailable: false, requiresKey: true },
  { id: 'openrouter', name: 'OpenRouter', kind: 'cloud', defaultBaseUrl: 'https://openrouter.ai/api/v1', discoveryAvailable: true, requiresKey: true }
];

export function providerDescriptor(id: AIProviderKind): ProviderDescriptor {
  return PROVIDER_DESCRIPTORS.find((d) => d.id === id) ?? PROVIDER_DESCRIPTORS[0];
}

export function resolveBaseUrl(id: AIProviderKind, override: string | null | undefined): string | null {
  const desc = providerDescriptor(id);
  if (override && override.trim()) return override.trim().replace(/\/+$/, '');
  return desc.defaultBaseUrl;
}

/** Validate a base URL (http/https, no embedded credentials). */
export function validateBaseUrl(url: string | null): string | null {
  if (!url) return 'A base URL is required.';
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return 'Invalid URL.';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return 'Only http:// and https:// endpoints are supported.';
  if (parsed.username || parsed.password) return 'URL must not contain credentials.';
  return null;
}

const REQUEST_TIMEOUT_MS = 12000;

async function requestJson(
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; json: unknown; error: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: { ...(init.headers ?? {}) },
      body: init.body,
      signal: controller.signal
    });
    let json: unknown = null;
    try {
      json = await res.json();
    } catch {
      // non-JSON body (e.g. HTML error page)
    }
    return { ok: res.ok, status: res.status, json, error: null };
  } catch (err) {
    return { ok: false, status: 0, json: null, error: err };
  } finally {
    clearTimeout(timer);
  }
}

function categoryForError(err: unknown): { category: AIConnectionTestResult['errorCategory']; message: string } {
  if (err instanceof Error && err.name === 'AbortError') {
    return { category: 'timeout', message: 'Connection timed out.' };
  }
  const e = err as { cause?: { code?: string; message?: string } };
  const cause = e?.cause as { code?: string; message?: string } | undefined;
  const code = cause?.code ?? '';
  if (code === 'ECONNREFUSED' || code === 'EADDRNOTAVAIL') {
    return { category: 'unreachable', message: 'Could not connect to the server. Is the service running?' };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ERR_NAME_NOT_RESOLVED') {
    return { category: 'invalid_endpoint', message: 'The endpoint could not be resolved. Check the base URL.' };
  }
  if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ETIMEDOUT') {
    return { category: 'unreachable', message: 'The connection was interrupted.' };
  }
  return { category: 'unreachable', message: `Network error: ${cause?.message ?? 'unknown'}` };
}

// ---------------------------------------------------------------------------
// Capability detection (REAL only)
// ---------------------------------------------------------------------------

const TEXT_YES: AIModelCapabilities = { text: true, vision: false, toolCalling: false, streaming: false };
const OPENAI_SHAPED: AIModelCapabilities = { text: true, vision: false, toolCalling: true, streaming: true };

/** Capabilities of an Ollama model — from the real /api/show response. */
function ollamaCapabilities(modelInfo: unknown, capabilities?: unknown): AIModelCapabilities {
  const info = (modelInfo ?? {}) as Record<string, unknown>;
  const caps = Array.isArray(capabilities) ? (capabilities as string[]) : Array.isArray(info.capabilities) ? (info.capabilities as string[]) : [];
  const vision = info.vision === true || caps.some((c) => c.toLowerCase().includes('vision'));
  const tools = caps.some((c) => c.toLowerCase() === 'tools' || c.toLowerCase() === 'tool_calls') || Boolean(info.tools);
  return { text: true, vision, toolCalling: tools, streaming: true };
}

/** Capabilities of an OpenAI-shaped model — from real /models metadata. */
function openaiCapabilities(modelMeta: unknown): AIModelCapabilities {
  const m = (modelMeta ?? {}) as Record<string, unknown>;
  const sp = (m.supported_parameters ?? m.capabilities ?? {}) as Record<string, unknown>;
  if (sp.images === true || sp.vision === true) {
    return {
      text: true,
      vision: true,
      toolCalling: sp.tool_call !== false,
      streaming: sp.stream !== false
    };
  }
  if (m.supported_parameters !== undefined) {
    // OpenRouter-style metadata present but no images → conservative real answer.
    return {
      text: true,
      vision: false,
      toolCalling: sp.tool_call === true,
      streaming: sp.stream === true
    };
  }
  // No metadata → conservative: text + streaming + tool calling (the
  // OpenAI-shaped chat API supports these), vision UNKNOWN = false (never
  // claim vision without evidence).
  return { ...OPENAI_SHAPED };
}

/** Capabilities of a Gemini model — from the real /models entry. */
function geminiCapabilities(modelMeta: unknown): AIModelCapabilities {
  const m = (modelMeta ?? {}) as Record<string, unknown>;
  const methods = Array.isArray(m.supportedGenerationMethods) ? (m.supportedGenerationMethods as string[]) : [];
  const canGenerate = methods.includes('generateContent');
  return {
    text: canGenerate,
    // The Gemini API accepts image input across the current model family
    // (documented API contract, not a name heuristic).
    vision: canGenerate,
    toolCalling: canGenerate,
    streaming: canGenerate
  };
}

const ANTHROPIC_CAPS: AIModelCapabilities = { text: true, vision: true, toolCalling: true, streaming: true };

// ---------------------------------------------------------------------------
// Model discovery
// ---------------------------------------------------------------------------

export async function listModels(
  id: AIProviderKind,
  baseUrl: string | null,
  apiKey: string
): Promise<{ ok: boolean; models: AIModelInfo[]; category: AIConnectionTestResult['errorCategory']; message: string }> {
  const url = resolveBaseUrl(id, baseUrl);
  const invalid = validateBaseUrl(url);
  if (invalid) return { ok: false, models: [], category: 'invalid_endpoint', message: invalid };

  try {
    if (id === 'ollama') {
      const res = await requestJson(`${url}/api/tags`);
      if (!res.ok) {
        return {
          ok: false,
          models: [],
          category: res.status >= 400 && res.status < 500 ? 'invalid_endpoint' : 'unreachable',
          message: res.status >= 400 && res.status < 500 ? `Ollama returned HTTP ${res.status}.` : 'Ollama is not responding.'
        };
      }
      const data = (res.json ?? {}) as { models?: unknown[] };
      const models = Array.isArray(data.models) ? data.models : [];
      return {
        ok: true,
        models: models.slice(0, 200).map((m) => {
          const mm = (m ?? {}) as Record<string, unknown>;
          const name = typeof mm.name === 'string' ? mm.name : typeof mm.model === 'string' ? (mm.model as string) : '';
          const caps = ollamaCapabilities(mm.model_info, mm.capabilities);
          return { id: name, name, capabilities: caps };
        }),
        category: null,
        message: ''
      };
    }

    if (id === 'gemini') {
      if (!apiKey) return { ok: false, models: [], category: 'auth', message: 'An API key is required for Gemini.' };
      const res = await requestJson(`${url}/v1beta/models?key=${encodeURIComponent(apiKey)}`);
      const mapped = mapCloudError(res);
      if (!mapped.ok) return { ok: false, models: [], category: mapped.category, message: mapped.message };
      const data = (res.json ?? {}) as { models?: unknown[] };
      const models = Array.isArray(data.models) ? data.models : [];
      return {
        ok: true,
        models: models.slice(0, 200).map((m) => {
          const mm = (m ?? {}) as Record<string, unknown>;
          const name = typeof mm.name === 'string' ? (mm.name as string).replace(/^models\//, '') : '';
          return { id: name, name, capabilities: geminiCapabilities(mm) };
        }),
        category: null,
        message: ''
      };
    }

    // OpenAI-shaped: openai, openai_compatible, openrouter
    const headers: Record<string, string> = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await requestJson(`${url}/models`, { headers });
    const mapped = mapCloudError(res);
    if (!mapped.ok) return { ok: false, models: [], category: mapped.category, message: mapped.message };
    const data = (res.json ?? {}) as { data?: unknown[] };
    const models = Array.isArray(data.data) ? data.data : [];
    return {
      ok: true,
      models: models.slice(0, 200).map((m) => {
        const mm = (m ?? {}) as Record<string, unknown>;
        const name = typeof mm.id === 'string' ? (mm.id as string) : '';
        return { id: name, name: typeof mm.name === 'string' ? (mm.name as string) : undefined, capabilities: openaiCapabilities(mm) };
      }),
      category: null,
      message: ''
    };
  } catch (err) {
    const c = categoryForError(err);
    return { ok: false, models: [], category: c.category, message: c.message };
  }
}

function mapCloudError(res: { ok: boolean; status: number; json: unknown }): { ok: boolean; category: AIConnectionTestResult['errorCategory']; message: string } {
  if (res.ok) return { ok: true, category: null, message: '' };
  if (res.status === 401 || res.status === 403) return { ok: false, category: 'auth', message: 'Authentication failed — the API key was rejected.' };
  if (res.status === 404) return { ok: false, category: 'invalid_endpoint', message: 'Invalid endpoint — the server returned 404. Check the base URL.' };
  if (res.status === 429) return { ok: false, category: 'other', message: 'Rate limited (HTTP 429). Try again shortly.' };
  const j = (res.json ?? {}) as { error?: { message?: string; code?: string } };
  const detail = j.error?.message ? ` ${String(j.error.message).slice(0, 200)}` : '';
  return { ok: false, category: 'other', message: `The server returned HTTP ${res.status}.${detail}` };
}

/** Detect capabilities for ONE model (deep per-model probe where available). */
export async function detectModelCapabilities(
  id: AIProviderKind,
  baseUrl: string | null,
  apiKey: string,
  model: string
): Promise<AIModelCapabilities> {
  const url = resolveBaseUrl(id, baseUrl) ?? '';
  try {
    if (id === 'ollama') {
      const res = await requestJson(`${url}/api/show`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model })
      });
      if (!res.ok) return { ...TEXT_YES };
      const j = (res.json ?? {}) as { model_info?: unknown; capabilities?: unknown };
      return ollamaCapabilities(j.model_info, j.capabilities);
    }
    if (id === 'anthropic') return { ...ANTHROPIC_CAPS };
    if (id === 'gemini') {
      const found = await listModels(id, baseUrl, apiKey);
      const m = found.models.find((x) => x.id.toLowerCase() === model.toLowerCase());
      return m ? m.capabilities : { ...TEXT_YES, streaming: true };
    }
    // OpenAI-shaped
    const found = await listModels(id, baseUrl, apiKey);
    const m = found.models.find((x) => x.id.toLowerCase() === model.toLowerCase());
    return m ? m.capabilities : { ...OPENAI_SHAPED };
  } catch {
    return { ...TEXT_YES };
  }
}

// ---------------------------------------------------------------------------
// Test connection
// ---------------------------------------------------------------------------

export async function testConnection(
  id: AIProviderKind,
  baseUrl: string | null,
  apiKey: string,
  model: string | null
): Promise<AIConnectionTestResult> {
  const found = await listModels(id, baseUrl, apiKey);
  if (!found.ok) {
    return {
      ok: false,
      provider: id,
      model: null,
      capabilities: null,
      errorCategory: found.category,
      message: found.message
    };
  }
  const models = found.models;
  let selected = model && models.some((m) => m.id.toLowerCase() === model.toLowerCase()) ? model : null;
  if (!selected && models.length > 0) selected = models[0].id;
  if (!selected) {
    return {
      ok: false,
      provider: id,
      model: null,
      capabilities: null,
      errorCategory: 'model_unavailable',
      message: 'Connected, but no models were reported by the endpoint.'
    };
  }
  const capabilities = await detectModelCapabilities(id, baseUrl, apiKey, selected);
  return {
    ok: true,
    provider: id,
    model: selected,
    capabilities,
    errorCategory: null,
    message: 'Connected.'
  };
}

// ---------------------------------------------------------------------------
// Chat (real generation)
// ---------------------------------------------------------------------------

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  text: string;
  /** Optional base64-encoded image for vision-capable models (data URL). */
  imageDataUrl?: string;
}

export async function chat(
  id: AIProviderKind,
  baseUrl: string | null,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number } = {}
): Promise<{ ok: boolean; text?: string; category: AIConnectionTestResult['errorCategory']; message: string }> {
  const url = resolveBaseUrl(id, baseUrl) ?? '';
  const hasImage = messages.some((m) => m.imageDataUrl);
  if (hasImage) {
    const caps = await detectModelCapabilities(id, baseUrl, apiKey, model);
    if (!caps.vision) {
      return { ok: false, category: 'unsupported', message: 'Model does not support vision.' };
    }
  }
  try {
    if (id === 'ollama') {
      const body = {
        model,
        stream: false,
        messages: messages.map((m) => ({
          role: m.role,
          content: m.text,
          ...(m.imageDataUrl ? { images: [m.imageDataUrl.split(',')[1] ?? m.imageDataUrl] } : {})
        })),
        options: { temperature: opts.temperature ?? 0.7, num_predict: opts.maxTokens ?? 1024 }
      };
      const res = await requestJson(`${url}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const j = (res.json ?? {}) as { error?: string };
        return {
          ok: false,
          category: res.status >= 400 && res.status < 500 ? 'auth' : 'unreachable',
          message: j.error ? `Ollama: ${String(j.error).slice(0, 200)}` : `Ollama returned HTTP ${res.status}.`
        };
      }
      const j = (res.json ?? {}) as { message?: { content?: string } };
      return { ok: true, text: j.message?.content ?? '', category: null, message: '' };
    }

    if (id === 'gemini') {
      if (!apiKey) return { ok: false, category: 'auth', message: 'An API key is required for Gemini.' };
      const body = {
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [
            { text: m.text },
            ...(m.imageDataUrl
              ? [{ inline_data: { mime_type: m.imageDataUrl.split(';')[0]?.replace('data:', '') ?? 'image/png', data: m.imageDataUrl.split(',')[1] ?? '' } }]
              : [])
          ]
        })),
        generationConfig: { temperature: opts.temperature ?? 0.7, maxOutputTokens: opts.maxTokens ?? 1024 }
      };
      const res = await requestJson(`${url}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const mapped = mapCloudError(res);
      if (!mapped.ok) return { ok: false, category: mapped.category, message: mapped.message };
      const j = (res.json ?? {}) as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
      const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
      return { ok: true, text, category: null, message: '' };
    }

    if (id === 'anthropic') {
      if (!apiKey) return { ok: false, category: 'auth', message: 'An API key is required for Anthropic.' };
      const body = {
        model,
        max_tokens: opts.maxTokens ?? 1024,
        temperature: opts.temperature ?? 0.7,
        messages: messages.map((m) => ({
          role: m.role,
          content: [
            { type: 'text', text: m.text },
            ...(m.imageDataUrl
              ? [
                  {
                    type: 'image',
                    source: {
                      type: 'base64',
                      media_type: m.imageDataUrl.split(';')[0]?.replace('data:', '') ?? 'image/png',
                      data: m.imageDataUrl.split(',')[1] ?? ''
                    }
                  }
                ]
              : [])
          ]
        }))
      };
      const res = await requestJson(`${url}/v1/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify(body)
      });
      const mapped = mapCloudError(res);
      if (!mapped.ok) return { ok: false, category: mapped.category, message: mapped.message };
      const j = (res.json ?? {}) as { content?: { type?: string; text?: string }[] };
      const text = (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
      return { ok: true, text, category: null, message: '' };
    }

    // OpenAI-shaped (openai / openai_compatible / openrouter)
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const body = {
      model,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.imageDataUrl
          ? [{ type: 'text', text: m.text }, { type: 'image_url', image_url: { url: m.imageDataUrl } }]
          : m.text
      })),
      max_tokens: opts.maxTokens ?? 1024,
      temperature: opts.temperature ?? 0.7
    };
    const res = await requestJson(`${url}/chat/completions`, { method: 'POST', headers, body: JSON.stringify(body) });
    const mapped = mapCloudError(res);
    if (!mapped.ok) return { ok: false, category: mapped.category, message: mapped.message };
    const j = (res.json ?? {}) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content ?? '';
    return { ok: true, text, category: null, message: '' };
  } catch (err) {
    const c = categoryForError(err);
    return { ok: false, category: c.category, message: c.message };
  }
}
