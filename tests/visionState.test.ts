import { describe, it, expect } from 'vitest';
import type { AIProviderConfig, AIProviderStatus } from '../src/shared/providerTypes';
import { visionAvailabilityFrom, visionAvailabilityLabel, type VisionAvailability } from '../src/shared/providerTypes';

// ---------------------------------------------------------------------------
// AI Vision honest-state derivation — regression tests for the sidebar/Settings
// \"AI Vision\" label. Vision must NEVER be inferred from the mere fact that a
// provider is configured: a text-only model stays text-only.
// ---------------------------------------------------------------------------

function config(partial: Partial<AIProviderConfig>): AIProviderConfig {
  return {
    providerId: 'openai',
    name: 'OpenAI',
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

function status(partial: Partial<AIProviderStatus>): AIProviderStatus {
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

describe('visionAvailabilityFrom — honest states only', () => {
  it('no provider configured → not_configured', () => {
    expect(visionAvailabilityFrom(null)).toBe('not_configured');
    expect(visionAvailabilityFrom(status({}))).toBe('not_configured');
  });

  it('provider configured but text-only model → text_only (never configured)', () => {
    const s = status({
      activeProvider: 'openai',
      activeConfig: config({ model: 'gpt-4o-mini' }),
      remoteEnabled: true,
      visionAvailable: false
    });
    expect(visionAvailabilityFrom(s)).toBe('text_only');
  });

  it('provider + genuinely vision-capable model → available', () => {
    const s = status({
      activeProvider: 'openai',
      activeConfig: config({ model: 'gpt-4o', capabilities: { text: true, vision: true, toolCalling: true, streaming: true } }),
      remoteEnabled: true,
      visionAvailable: true
    });
    expect(visionAvailabilityFrom(s)).toBe('available');
  });

  it('provider configured but connection/model discovery failed → unavailable', () => {
    const s = status({
      activeProvider: 'ollama',
      activeConfig: config({ model: 'llava', lastError: 'Could not connect to the server.' }),
      remoteEnabled: true,
      visionAvailable: false
    });
    expect(visionAvailabilityFrom(s)).toBe('unavailable');
  });

  it('a successful TEXT-ONLY connection must NOT enable vision', () => {
    // lastTestedAt set, no lastError — the test succeeded — but the model is
    // text-only: vision stays off.
    const s = status({
      activeProvider: 'openai',
      activeConfig: config({
        model: 'gpt-4o-mini',
        lastTestedAt: Date.now(),
        capabilities: { text: true, vision: false, toolCalling: true, streaming: true }
      }),
      remoteEnabled: true,
      visionAvailable: false
    });
    expect(visionAvailabilityFrom(s)).toBe('text_only');
  });

  it('active provider with no model selected yet → not_configured', () => {
    const s = status({ activeProvider: 'ollama', activeConfig: config({ model: null }), remoteEnabled: true });
    expect(visionAvailabilityFrom(s)).toBe('not_configured');
  });
});

describe('visionAvailabilityLabel — human labels for each state', () => {
  const cases: [VisionAvailability, string][] = [
    ['not_configured', 'Not configured'],
    ['text_only', 'Model does not support vision'],
    ['available', 'Available · Configured'],
    ['unavailable', 'Unavailable']
  ];
  for (const [state, label] of cases) {
    it(`${state} → \"${label}\"`, () => {
      expect(visionAvailabilityLabel(state).label).toBe(label);
      expect(visionAvailabilityLabel(state).detail.length).toBeGreaterThan(0);
    });
  }
});
