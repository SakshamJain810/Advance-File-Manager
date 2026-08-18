import { describe, it, expect } from 'vitest';
import { NoVisionProvider, visionRegistry, analyzeVision } from '../src/main/agent/vision';

describe('vision mode foundation', () => {
  it('default provider reports not_configured instead of faking results', async () => {
    const provider = new NoVisionProvider();
    expect(provider.configured).toBe(false);
    const result = await provider.analyze({ type: 'screenshot', data: {} });
    expect(result.available).toBe(false);
    expect(result.configured).toBe(false);
    expect(result.status).toBe('not_configured');
    expect(result.provider).toBeNull();
    expect(result.observations).toBeUndefined();
    expect(result.error).toMatch(/not configured/i);
  });

  it('registry status reflects the configured provider', () => {
    const status = visionRegistry.status();
    expect(status.status).toBe('not_configured');
    expect(status.available).toBe(false);
  });

  it('analyzeVision returns the honest not-configured result', async () => {
    const result = await analyzeVision({ type: 'folder_visualization', data: {} });
    expect(result.status).toBe('not_configured');
  });

  it('a registered provider takes over (future provider slot)', async () => {
    const fake = {
      id: 'test-provider',
      name: 'Test Provider',
      configured: true,
      capabilities: ['image', 'screenshot'] as const,
      async analyze() {
        return {
          available: true,
          configured: true,
          status: 'ready' as const,
          provider: 'test-provider',
          observations: [{ area: 'ui', summary: 'ok', details: {}, confidence: 1 }]
        };
      }
    };
    visionRegistry.register(fake);
    const status = visionRegistry.status();
    expect(status.status).toBe('ready');
    expect(status.provider).toBe('test-provider');
    // restore
    visionRegistry.register(new NoVisionProvider());
    expect(visionRegistry.status().status).toBe('not_configured');
  });

  it('capability discovery reflects the real provider (empty when none)', () => {
    const none = visionRegistry.status();
    expect(none.capabilities).toEqual([]);

    const fake = {
      id: 'cap-provider',
      name: 'Cap Provider',
      configured: true,
      capabilities: ['image', 'folder'] as const,
      async analyze() {
        return {
          available: true,
          configured: true,
          status: 'ready' as const,
          provider: 'cap-provider',
          capabilities: ['image', 'folder'],
          observations: []
        };
      }
    };
    visionRegistry.register(fake);
    expect(visionRegistry.status().capabilities).toEqual(['image', 'folder']);
    visionRegistry.register(new NoVisionProvider());
  });
});
