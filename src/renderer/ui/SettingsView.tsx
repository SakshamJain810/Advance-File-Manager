import { useEffect, useState } from 'react';
import { useSettingsStore } from '../store/settingsStore';
import { settingsController } from '../controllers/settingsController';
import { filesystemService } from '../services/filesystemService';
import { useAIProviderStore } from '../store/aiProviderStore';
import { aiProviderController } from '../controllers/aiProviderController';
import type { VisionResult } from '../../shared/agentTypes';
import type { ProviderDefinition } from '../../shared/types';
import type { AIProviderKind } from '../../shared/providerTypes';
import { visionAvailabilityFrom, visionAvailabilityLabel } from '../../shared/providerTypes';
import { VisionIcon } from './components/icons';
import { semClass } from './components/tokens';

// ---------------------------------------------------------------------------
// AI Providers — real configuration flow (Part A).
// The store keeps secrets in the main process; this UI only ever receives
// apiKeySet flags and honest capability booleans.
// ---------------------------------------------------------------------------

const PROVIDER_ORDER: AIProviderKind[] = ['ollama', 'openai', 'openai_compatible', 'gemini', 'anthropic', 'openrouter'];
const PROVIDER_LABELS: Record<AIProviderKind, string> = {
  ollama: 'Ollama',
  openai: 'OpenAI',
  openai_compatible: 'OpenAI-compatible',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic Claude',
  openrouter: 'OpenRouter'
};

function AiProvidersSection(): React.JSX.Element {
  const status = useAIProviderStore((s) => s.status);
  const models = useAIProviderStore((s) => s.models);
  const busy = useAIProviderStore((s) => s.busy);
  const error = useAIProviderStore((s) => s.error);
  // Null until the user picks a provider: the form then shows the PERSISTED
  // active provider (never silently defaults to Ollama after a restart).
  const [selected, setSelected] = useState<AIProviderKind | null>(null);
  const providerId: AIProviderKind = selected ?? status?.activeProvider ?? 'ollama';
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState('');
  const [manualModel, setManualModel] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testKind, setTestKind] = useState<'ok' | 'err' | null>(null);
  const [saving, setSaving] = useState(false);
  const [modelList, setModelList] = useState<string[]>([]);

  useEffect(() => {
    void aiProviderController.refresh();
  }, []);

  // When the status arrives (or the selected provider changes), prefill the
  // form from the REAL stored configuration of the provider being shown.
  const config = status?.providers.find((p) => p.providerId === providerId) ?? null;
  useEffect(() => {
    setBaseUrl(config?.baseUrl ?? '');
    setModel(config?.model ?? '');
    setApiKey('');
    setTestResult(null);
    setTestKind(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId, status?.activeProvider]);

  useEffect(() => {
    setModelList(models.map((m) => m.id));
  }, [models]);

  const active = status?.activeProvider;
  const isActive = active === providerId;

  async function runTest(): Promise<void> {
    setTestResult(null);
    setTestKind(null);
    const msg = await aiProviderController.testConnection(providerId, baseUrl || null, apiKey);
    if (!msg) return;
    if (msg.startsWith('Connected')) {
      setTestResult(msg);
      setTestKind('ok');
      await aiProviderController.refresh();
    } else {
      setTestResult(msg);
      setTestKind('err');
    }
  }

  async function runDiscovery(): Promise<void> {
    const found = await aiProviderController.listModels(providerId, baseUrl || null);
    setModelList(found);
    if (found.length === 0) setTestResult('No models found — check the endpoint or enter the model name manually.');
  }

  async function save(): Promise<void> {
    setSaving(true);
    try {
      const ok = await aiProviderController.save({
        providerId,
        baseUrl: baseUrl || null,
        apiKey,
        model: model || null,
        refreshCapabilities: true
      });
      if (ok) {
        setTestResult('Configuration saved. Run Test Connection to verify it.');
        setTestKind('ok');
        await aiProviderController.refresh();
      }
    } finally {
      setSaving(false);
    }
  }

  const needsKey = providerId !== 'ollama';
  const keyMissing = needsKey && !config?.apiKeySet && !apiKey;

  return (
    <div className="ai-providers">
      {/* Provider selector */}
      <div className="form-row">
        <label className="form-label">Provider</label>
        <select
          value={providerId}
          onChange={(e) => setSelected(e.target.value as AIProviderKind)}
        >
          {PROVIDER_ORDER.map((id) => (
            <option key={id} value={id}>{PROVIDER_LABELS[id]}</option>
          ))}
        </select>
        {isActive && <span className="status-tag ok">Active</span>}
        {!isActive && status && (
          <button
            className="btn secondary small"
            onClick={() => void aiProviderController.setActive(providerId)}
          >
            Set active
          </button>
        )}
      </div>

      {/* Connection mode + base URL */}
      <div className="form-row">
        <label className="form-label">Connection</label>
        <span className="muted small">
          {providerId === 'ollama' ? 'Local' : 'Cloud / API'}
        </span>
      </div>
      <div className="form-row">
        <label className="form-label">Base URL</label>
        <input
          className="form-input mono-input"
          value={baseUrl}
          placeholder={providerId === 'openai_compatible' ? 'https://your-endpoint/v1' : providerId === 'ollama' ? 'http://localhost:11434' : undefined}
          onChange={(e) => setBaseUrl(e.target.value)}
          spellCheck={false}
        />
      </div>

      {/* API key — only a masked flag is ever shown back; the raw key is never
          returned to the renderer after saving. */}
      {needsKey && (
        <div className="form-row">
          <label className="form-label">API Key</label>
          <input
            className="form-input"
            type="password"
            value={apiKey}
            placeholder={config?.apiKeySet ? '•••••••••• (stored securely in the OS credential store)' : 'Paste your key'}
            onChange={(e) => setApiKey(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          {config?.apiKeySet && (
            <button
              className="btn secondary small"
              title="Remove the stored key from the OS credential store"
              onClick={() => void aiProviderController.clearKey(providerId)}
            >
              Clear key
            </button>
          )}
        </div>
      )}

      {/* Model — discovery where the provider supports it, manual entry otherwise. */}
      <div className="form-row">
        <label className="form-label">Model</label>
        {manualModel || modelList.length === 0 ? (
          <input
            className="form-input mono-input"
            value={model}
            placeholder="model-name"
            onChange={(e) => setModel(e.target.value)}
            spellCheck={false}
          />
        ) : (
          <select value={model} onChange={(e) => setModel(e.target.value)}>
            <option value="">— select a model —</option>
            {modelList.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        )}
        {modelList.length > 0 && (
          <button
            className="btn secondary small"
            onClick={() => setManualModel((v) => !v)}
            title="Type a model name manually"
          >
            {manualModel ? 'Use list' : 'Manual'}
          </button>
        )}
      </div>

      {/* Capabilities — real detected capabilities, never shown as available
          unless the model genuinely supports them. */}
      <div className="form-row">
        <label className="form-label">Capabilities</label>
        <div className="cap-list">
          {['Text', 'Vision', 'Tool Calling', 'Streaming'].map((c) => {
            const on =
              c === 'Text' ? config?.capabilities.text === true
                : c === 'Vision' ? config?.capabilities.vision === true
                  : c === 'Tool Calling' ? config?.capabilities.toolCalling === true
                    : config?.capabilities.streaming === true;
            return (
              <span key={c} className={`cap-chip${on ? ' on' : ''}`} title={on ? 'Detected from the provider' : 'Not detected / unsupported'}>
                {on ? '☑' : '☐'} {c}
              </span>
            );
          })}
        </div>
      </div>

      {keyMissing && (
        <div className="banner error">This provider requires an API key before the connection can be tested.</div>
      )}
      {error && <div className="banner error">{error}</div>}
      {testResult && (
        <div className={`banner ${testKind === 'ok' ? 'ok' : 'error'}`}>{testResult}</div>
      )}

      <div className="props-actions" style={{ padding: 0, border: 0 }}>
        <button className="btn secondary" disabled={busy} onClick={() => void runTest()}>
          {busy ? 'Testing…' : 'Test Connection'}
        </button>
        <button className="btn secondary" disabled={busy} onClick={() => void runDiscovery()}>
          Discover models
        </button>
        <button className="btn primary" disabled={busy || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
      <div className="muted small-note">
        API keys are stored in the OS-encrypted credential store (safeStorage/DPAPI) — never in
        localStorage or plain renderer JSON. The raw key is never sent back to this window.
      </div>
    </div>
  );
}

/** Default model roles — which model powers text, vision and agent work. */
function ModelDefaultsSection(): React.JSX.Element {
  const status = useAIProviderStore((s) => s.status);
  const models = useAIProviderStore((s) => s.models);
  const defaults = status?.defaults;
  const [textModel, setTextModel] = useState('');
  const [visionModel, setVisionModel] = useState('');
  const [agentModel, setAgentModel] = useState('');

  useEffect(() => {
    if (defaults) {
      setTextModel(defaults.textModel ?? '');
      setVisionModel(defaults.visionModel ?? '');
      setAgentModel(defaults.agentModel ?? '');
    }
  }, [defaults]);

  if (!status) return <div className="muted small">Loading model defaults…</div>;

  const allModelIds = models.length > 0 ? models.map((m) => m.id) : [];
  // The VISION selector only lists models with REAL detected vision capability
  // (never a name heuristic). When no capability metadata is available the
  // honest state is "capability unknown" — manual entry stays available.
  const visionCapableIds = new Set(models.filter((m) => m.capabilities.vision === true).map((m) => m.id));
  const visionModelIds = visionCapableIds.size > 0
    ? models.filter((m) => visionCapableIds.has(m.id)).map((m) => m.id)
    : allModelIds;
  const visionCapabilityKnown = models.length > 0 && visionCapableIds.size > 0;

  // A saved default model that is NOT in the currently discovered list is shown
  // explicitly as "saved" — it is never silently replaced or cleared.
  const ModelSelect = ({ value, onChange, placeholder, options }: { value: string; onChange: (v: string) => void; placeholder: string; options: string[] }) => (
    <select className="model-default-select" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder}</option>
      {value && !options.includes(value) && <option value={value}>{value} (saved — not in the discovered list)</option>}
      {options.map((m) => (
        <option key={m} value={m}>{m}</option>
      ))}
    </select>
  );

  async function saveDefaults(): Promise<void> {
    await aiProviderController.setDefaults({
      textModel: textModel || null,
      visionModel: visionModel || null,
      agentModel: agentModel || null
    });
  }

  return (
    <div className="ai-defaults">
      <div className="form-row">
        <label className="form-label">Default Text Model</label>
        <ModelSelect value={textModel} onChange={setTextModel} placeholder="— none —" options={allModelIds} />
      </div>
      <div className="form-row">
        <label className="form-label">Default Vision Model</label>
        <ModelSelect value={visionModel} onChange={setVisionModel} placeholder="— none —" options={visionModelIds} />
      </div>
      {!visionCapabilityKnown && models.length > 0 && (
        <div className="muted small">
          Vision capability is unknown for these models (the provider does not report it) — verify
          with Test Connection before selecting a vision model.
        </div>
      )}
      <div className="form-row">
        <label className="form-label">Default Agent Model</label>
        <ModelSelect value={agentModel} onChange={setAgentModel} placeholder="— none —" options={allModelIds} />
      </div>
      <div className="props-actions" style={{ padding: 0, border: 0 }}>
        <button className="btn secondary" onClick={() => void saveDefaults()}>Save defaults</button>
      </div>
      <div className="muted small-note">
        Vision is available only when the configured vision model genuinely supports it — never
        displayed as available otherwise.
      </div>
    </div>
  );
}

export function SettingsView(): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => s.loaded);
  const error = useSettingsStore((s) => s.error);
  const [vision, setVision] = useState<VisionResult | null>(null);
  const status = useAIProviderStore((s) => s.status);

  useEffect(() => {
    if (!loaded) void settingsController.load();
    // Honest vision provider status from the main process.
    void filesystemService.agentVisionStatus().then((res) => {
      if (res.ok && res.data) setVision(res.data);
    });
  }, [loaded]);

  if (!settings) {
    return (
      <div className="panel">
        <div className="panel-header">Settings</div>
        <div className="panel-body">
          <div className="empty-hint">Loading…</div>
        </div>
      </div>
    );
  }

  // Honest four-state Vision derivation from the REAL provider status (shared
  // helper — the sidebar and this view can never disagree).
  const visionState = visionAvailabilityFrom(status);
  const visionLabel = visionAvailabilityLabel(visionState);
  const visionCapable = visionState === 'available';

  return (
    <div className="panel">
      <div className="panel-header">Settings</div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        <div className="form-row">
          <label className="form-label">Startup location</label>
          <select
            value={settings.startupLocation}
            onChange={(e) =>
              void settingsController.patch({ startupLocation: e.target.value as 'home' | 'last' })
            }
          >
            <option value="home">Home directory</option>
            <option value="last">Last opened folder</option>
          </select>
        </div>
        <div className="form-row">
          <label className="form-label">
            <input
              type="checkbox"
              checked={settings.confirmDelete}
              onChange={(e) => void settingsController.patch({ confirmDelete: e.target.checked })}
            />
            Ask for confirmation before deleting
          </label>
        </div>
        <div className="form-row">
          <label className="form-label">
            <input
              type="checkbox"
              checked={settings.showHiddenFiles}
              onChange={(e) => void settingsController.patch({ showHiddenFiles: e.target.checked })}
            />
            Show hidden files
          </label>
        </div>
        <div className="form-row">
          <label className="form-label">
            <input
              type="checkbox"
              checked={settings.showFileExtensions}
              onChange={(e) => void settingsController.patch({ showFileExtensions: e.target.checked })}
            />
            Show file extensions
          </label>
        </div>

        <h4 className="dashboard-h4">AI Providers</h4>
        <AiProvidersSection />

        <h4 className="dashboard-h4">Default Models</h4>
        <ModelDefaultsSection />

        <h4 className="dashboard-h4">AI Vision</h4>
        {status?.note && (
          <div className="banner warning" title="Fallback reason from the provider registry">
            {status.note}
          </div>
        )}
        <div className="settings-vision">
          <span className="settings-vision-icon"><VisionIcon size={16} /></span>
          <div className="settings-vision-body">
            <div className="settings-vision-title">
              AI Vision
              <span className={`status-tag ${semClass(visionState === 'available' ? 'success' : visionState === 'unavailable' ? 'danger' : visionState === 'text_only' ? 'warning' : 'normal')}`}>
                {status === null && vision === null
                  ? 'Checking…'
                  : visionLabel.label}
              </span>
            </div>
            <div className="muted small">
              {visionCapable
                ? `Provider: ${status?.activeConfig?.name ?? vision?.provider ?? 'configured'} · Vision model: ${status?.defaults?.visionModel ?? status?.activeConfig?.model ?? 'selected model'}`
                : visionState === 'text_only'
                  ? `The active ${status?.activeConfig?.name ?? 'provider'} model does not support image input. Choose a vision-capable model in Default Models.`
                  : visionState === 'unavailable'
                    ? 'The provider connection or model discovery failed — check the connection and retry.'
                    : 'No AI provider is configured — connect one above to enable vision.'}
            </div>
          </div>
        </div>

        <h4 className="dashboard-h4">Providers</h4>
        <ProviderRegistryView />
        <div className="muted small-note">Settings are saved automatically.</div>
      </div>
    </div>
  );
}

/** Phase 18/16: shows the REAL provider registry state (honest availability). */
function ProviderRegistryView(): React.JSX.Element {
  const [providers, setProviders] = useState<ProviderDefinition[] | null>(null);
  useEffect(() => {
    void filesystemService.providerList().then((res) => {
      if (res.ok && res.data) setProviders(res.data);
    });
  }, []);
  if (!providers) return <div className="muted small">Loading providers…</div>;
  const byKind = new Map<string, ProviderDefinition[]>();
  for (const p of providers) {
    const list = byKind.get(p.kind) ?? [];
    list.push(p);
    byKind.set(p.kind, list);
  }
  const configuredCount = providers.filter((p) => p.configured).length;
  return (
    <div className="provider-list">
      <div className="muted small">
        {providers.length} registered provider(s) · {configuredCount} configured — state comes from the real registry in the main process, never the renderer.
      </div>
      {[...byKind.entries()].map(([kind, defs]) => (
        <div key={kind} className="provider-group">
          <div className="provider-kind">{kind}</div>
          {defs.map((p) => {
            // Honest four-state distinction derived from REAL registry fields:
            // configured → Available · Configured; requiresAuth without config
            // → Not configured; a provider that cannot function here → Unavailable.
            const unavailable = !p.configured && !p.requiresAuth;
            const label = p.configured
              ? 'Available · Configured'
              : unavailable
                ? 'Unavailable'
                : 'Not configured';
            return (
              <div key={p.id} className="provider-row">
                <span className="provider-name" title={p.id}>{p.name}</span>
                <span className={`status-tag${p.configured ? ' ok' : ''}`}>{label}</span>
                {p.configured && p.requiresAuth && <span className="status-tag">Auth required</span>}
                {p.unavailableReason && <span className="muted small provider-reason">{p.unavailableReason}</span>}
                <span className="muted small provider-caps">{p.capabilities.join(', ')}</span>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
