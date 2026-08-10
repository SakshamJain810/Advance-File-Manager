import { describe, it, expect } from 'vitest';
import {
  SEMANTIC_COLOR_TOKENS,
  SEMANTIC_COLOR_STATES,
  colorForAgentStatus,
  colorForRisk,
  colorForDriveKind
} from '../src/shared/colorLanguage';

describe('semantic color language', () => {
  it('defines all required semantic states', () => {
    const required = [
      'normal',
      'selected',
      'safe',
      'warning',
      'danger',
      'executing',
      'success',
      'error',
      'ai',
      'folder',
      'file',
      'system',
      'network',
      'storage'
    ];
    for (const s of required) {
      expect(SEMANTIC_COLOR_TOKENS[s], `missing state ${s}`).toBeDefined();
    }
  });

  it('every token has a role and description', () => {
    for (const s of SEMANTIC_COLOR_STATES) {
      expect(SEMANTIC_COLOR_TOKENS[s].role.length).toBeGreaterThan(0);
      expect(SEMANTIC_COLOR_TOKENS[s].description.length).toBeGreaterThan(0);
    }
  });

  it('maps agent statuses to colour states', () => {
    expect(colorForAgentStatus('completed')).toBe('success');
    expect(colorForAgentStatus('failed')).toBe('error');
    expect(colorForAgentStatus('awaiting_confirmation')).toBe('warning');
    expect(colorForAgentStatus('executing')).toBe('executing');
    expect(colorForAgentStatus('idle')).toBe('normal');
  });

  it('maps risk levels to colour states', () => {
    expect(colorForRisk('destructive')).toBe('danger');
    expect(colorForRisk('high')).toBe('warning');
    expect(colorForRisk('read')).toBe('safe');
  });

  it('maps drive kinds to colour states', () => {
    expect(colorForDriveKind('fixed')).toBe('storage');
    expect(colorForDriveKind('network')).toBe('network');
    expect(colorForDriveKind('unknown')).toBe('system');
  });
});
