import type { SemanticColorState } from '../../../shared/colorLanguage';

// ---------------------------------------------------------------------------
// Visual token system. All colors live as CSS custom properties in styles.css
// (:root). Components reference them through these helpers so nothing hardcodes
// arbitrary hex values. The semantic states come from the shared color-language
// foundation (Phase 2).
// ---------------------------------------------------------------------------

export const SEMANTIC_CSS_VAR: Record<SemanticColorState, string> = {
  normal: 'var(--c-normal)',
  selected: 'var(--c-selected)',
  safe: 'var(--c-safe)',
  warning: 'var(--c-warning)',
  danger: 'var(--c-danger)',
  executing: 'var(--c-executing)',
  success: 'var(--c-success)',
  error: 'var(--c-error)',
  ai: 'var(--c-ai)',
  folder: 'var(--c-folder)',
  file: 'var(--c-file)',
  system: 'var(--c-system)',
  network: 'var(--c-network)',
  storage: 'var(--c-storage)'
};

/** Class name for a semantic treatment (defined in styles.css). */
export function semClass(state: SemanticColorState): string {
  return `sem-${state}`;
}

/** Inline style helper: color for a semantic state. */
export function semColor(state: SemanticColorState): string {
  return SEMANTIC_CSS_VAR[state];
}

export const SPACE = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px'
} as const;
