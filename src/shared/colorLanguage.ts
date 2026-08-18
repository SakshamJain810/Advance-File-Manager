import type { AgentStatus, RiskLevel } from './agentTypes';

// ---------------------------------------------------------------------------
// Semantic color language
// ---------------------------------------------------------------------------
// Phase 2 defines the *semantic states* only. The concrete palette is applied
// during the UI redesign phase — components must consume these states instead
// of hardcoding colors, so the palette can change in one place later.

export type SemanticColorState =
  | 'normal'
  | 'selected'
  | 'safe'
  | 'warning'
  | 'danger'
  | 'executing'
  | 'success'
  | 'error'
  | 'ai'
  | 'folder'
  | 'file'
  | 'system'
  | 'network'
  | 'storage';

export interface SemanticColorToken {
  state: SemanticColorState;
  /** What this state means in the UI. */
  role: string;
  /** Where the state is typically applied. */
  description: string;
}

export const SEMANTIC_COLOR_TOKENS: Record<SemanticColorState, SemanticColorToken> = {
  normal: { state: 'normal', role: 'Default content state', description: 'Files, folders and controls at rest.' },
  selected: { state: 'selected', role: 'User selection', description: 'Active selection highlight.' },
  safe: { state: 'safe', role: 'Non-destructive action', description: 'Read-only or reversible actions.' },
  warning: { state: 'warning', role: 'Caution needed', description: 'Bulk or potentially destructive operations.' },
  danger: { state: 'danger', role: 'Destructive action', description: 'Irreversible operations such as delete.' },
  executing: { state: 'executing', role: 'Work in progress', description: 'Active tool execution / scanning.' },
  success: { state: 'success', role: 'Positive outcome', description: 'Completed steps and healthy metrics.' },
  error: { state: 'error', role: 'Failure', description: 'Failed operations and errors.' },
  ai: { state: 'ai', role: 'Agent / intelligence', description: 'Agent status, plans and AI-driven elements.' },
  folder: { state: 'folder', role: 'Directory', description: 'Folder-type elements.' },
  file: { state: 'file', role: 'File', description: 'File-type elements.' },
  system: { state: 'system', role: 'System / OS', description: 'System-level items (drives, settings).' },
  network: { state: 'network', role: 'Network', description: 'Network shares and remote resources.' },
  storage: { state: 'storage', role: 'Storage', description: 'Capacity, usage and drive health.' }
};

export const SEMANTIC_COLOR_STATES: SemanticColorState[] = Object.keys(
  SEMANTIC_COLOR_TOKENS
) as SemanticColorState[];

// ---------------------------------------------------------------------------
// Mapping helpers: agent/risk states → semantic color states
// ---------------------------------------------------------------------------

/** Maps an orchestrator status to the semantic state a future UI should paint. */
export function colorForAgentStatus(status: AgentStatus): SemanticColorState {
  switch (status) {
    case 'idle':
      return 'normal';
    case 'thinking':
    case 'planning':
    case 'executing':
    case 'verifying':
      return 'executing';
    case 'awaiting_confirmation':
      return 'warning';
    case 'completed':
      return 'success';
    case 'failed':
      return 'error';
    case 'cancelled':
      return 'normal';
  }
}

/** Maps a risk level to the semantic state a future UI should paint. */
export function colorForRisk(risk: RiskLevel): SemanticColorState {
  switch (risk) {
    case 'read':
      return 'safe';
    case 'low':
      return 'normal';
    case 'medium':
      return 'warning';
    case 'high':
    case 'critical':
      return 'warning';
    case 'destructive':
    case 'blocked':
      return 'danger';
  }
}

/** Maps a drive kind to a semantic state. */
export function colorForDriveKind(kind: DriveKindLike): SemanticColorState {
  switch (kind) {
    case 'fixed':
      return 'storage';
    case 'removable':
      return 'warning';
    case 'network':
      return 'network';
    default:
      return 'system';
  }
}

type DriveKindLike = 'fixed' | 'removable' | 'network' | 'unknown' | undefined;
