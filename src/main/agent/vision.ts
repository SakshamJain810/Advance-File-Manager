import type { VisionInput, VisionResult } from '../../shared/agentTypes';

// ---------------------------------------------------------------------------
// AI Vision Mode foundation.
//
// Provider-neutral abstraction for future visual analysis of screenshots, file
// previews, folder visualizations and UI state. No visual AI model is built
// here and nothing is faked — until a concrete vision provider is registered,
// every analyze() call returns an explicit `not_configured` state.
// ---------------------------------------------------------------------------

export interface VisionProvider {
  readonly id: string;
  readonly name: string;
  /** True when credentials/model are actually available. */
  readonly configured: boolean;
  analyze(input: VisionInput): Promise<VisionResult>;
}

/**
 * The default provider. It reports that vision is not configured instead of
 * fabricating observations, so consumers can degrade gracefully.
 */
export class NoVisionProvider implements VisionProvider {
  readonly id = 'none';
  readonly name = 'No Vision Provider';
  readonly configured = false;

  async analyze(_input: VisionInput): Promise<VisionResult> {
    return {
      available: false,
      configured: false,
      status: 'not_configured',
      provider: null,
      error:
        'Vision provider not configured. AFM-X can analyze filesystem data locally, but visual AI analysis requires a vision-capable provider in a future phase.'
    };
  }
}

class VisionRegistry {
  private provider: VisionProvider = new NoVisionProvider();

  register(provider: VisionProvider): void {
    this.provider = provider;
  }

  get(): VisionProvider {
    return this.provider;
  }

  status(): VisionResult {
    const p = this.provider;
    return {
      available: p.configured,
      configured: p.configured,
      status: p.configured ? 'ready' : 'not_configured',
      provider: p.configured ? p.id : null,
      error: p.configured ? undefined : 'Vision provider not configured.'
    };
  }
}

export const visionRegistry = new VisionRegistry();

/** Analyze visual input through the registered provider (honest result). */
export function analyzeVision(input: VisionInput): Promise<VisionResult> {
  return visionRegistry.get().analyze(input);
}
