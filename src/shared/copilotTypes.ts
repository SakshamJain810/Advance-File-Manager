// ---------------------------------------------------------------------------
// Phase 20 — AFM-X Copilot.
//
// A proactive intelligence layer OVER the existing Agent/tools/analytics.
// Copilot never fabricates data and never touches the filesystem itself —
// every approved action routes through the existing Agent (plan → risk →
// confirmation → execute → verify). Every insight is backed by real
// measurements; when evidence is insufficient the UI shows "Not enough data"
// instead of guessing.
// ---------------------------------------------------------------------------

export type CopilotInsightKind =
  | 'storage_pressure'
  | 'large_files'
  | 'duplicates'
  | 'old_installers'
  | 'downloads_clutter'
  | 'large_folders'
  | 'storage_growth'
  | 'recycle_bin'
  | 'cleanup_opportunities'
  | 'automation_opportunity'
  | 'recently_changed'
  | 'organization';

export function isCopilotInsightKind(k: unknown): k is CopilotInsightKind {
  return (
    k === 'storage_pressure' || k === 'large_files' || k === 'duplicates' ||
    k === 'old_installers' || k === 'downloads_clutter' || k === 'large_folders' ||
    k === 'storage_growth' || k === 'recycle_bin' || k === 'cleanup_opportunities' ||
    k === 'automation_opportunity' || k === 'recently_changed' || k === 'organization'
  );
}

export const COPILOT_INSIGHT_LABELS: Record<CopilotInsightKind, string> = {
  storage_pressure: 'Storage pressure',
  large_files: 'Large files',
  duplicates: 'Duplicate files',
  old_installers: 'Old installers',
  downloads_clutter: 'Downloads clutter',
  large_folders: 'Large folders',
  storage_growth: 'Storage growth',
  recycle_bin: 'Recycle Bin size',
  cleanup_opportunities: 'Cleanup opportunities',
  automation_opportunity: 'Automation opportunity',
  recently_changed: 'Recently changed',
  organization: 'Organization'
};

export type CopilotSeverity = 'critical' | 'high' | 'medium' | 'low';

export type CopilotState =
  | 'idle'
  | 'discovering'
  | 'analyzing'
  | 'ready'
  | 'action_available'
  | 'waiting_for_approval'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'dismissed'
  | 'failed';

export interface CopilotInsight {
  /** Stable per-refresh id. */
  id: string;
  kind: CopilotInsightKind;
  title: string;
  severity: CopilotSeverity;
  /** Why this matters, in plain language. */
  reason: string;
  /** The REAL numbers behind the insight. */
  evidence: string;
  /** What it means for the user. */
  impact: string;
  /** What the user can do about it. */
  suggestedAction: string;
  /** Real bytes this category could free (overlap-safe when combined). */
  recoverableBytes: number;
  /** Real affected paths — never invented. Capped for safety/readability. */
  affectedPaths: string[];
  /**
   * Internal: REAL per-path recoverable bytes (used for the overlap-safe
   * recovery summary). Each path's bytes are the file's real size — the same
   * file listed by two categories is counted once. Capped for size.
   */
  _recoveryPaths?: { path: string; bytes: number }[];
  /** Scope the insight was computed for (drive root, Downloads, …). */
  scope: string;
  scopeLabel: string;
  /**
   * Confidence is DERIVED from the data (hash-based duplicates → high,
   * budget-truncated walks → medium). Never arbitrary.
   */
  confidence: 'high' | 'medium' | 'low';
  /** When this insight's evidence snapshot was taken. */
  snapshotAt: number;
}

/**
 * Overlap-safe recovery summary. Categories can share files (a large file may
 * also be an old installer); the unique total counts each path once.
 */
export interface CopilotRecoverySummary {
  /** Unique recoverable bytes across ALL insights (paths counted once). */
  uniqueBytes: number;
  /** Sum of per-category recoverable bytes (may double-count overlaps). */
  grossBytes: number;
  /** Bytes that appear in more than one category (double-counted). */
  overlapBytes: number;
  /** Human explanation of how the number was calculated. */
  explanation: string;
}

export type CopilotActionKind =
  | 'trash'
  | 'delete'
  | 'empty_recycle_bin'
  | 'analyze'
  | 'automation_draft';

export interface CopilotActionPlan {
  insightId: string;
  kind: CopilotInsightKind;
  title: string;
  /** What was found (real evidence). */
  found: string;
  /** Why it matters. */
  why: string;
  /** Real affected files (capped — the agent acts on these exact paths). */
  affectedPaths: string[];
  affectedSizeBytes: number;
  /** Planned changes, in order. */
  plannedChanges: string[];
  risk: 'low' | 'medium' | 'high' | 'critical';
  /**
   * The EXACT agent request text that executes this plan through the existing
   * Agent (its own risk engine + confirmation gate still apply).
   */
  agentRequestText: string;
  /** For kind === 'automation_draft' — the draft to review before creating. */
  automationDraft?: {
    name: string;
    description: string;
    triggerLabel: string;
    actionLabel: string;
    scopeDir: string;
  };
}

export interface CopilotSnapshot {
  state: CopilotState;
  insights: CopilotInsight[];
  /** Honest insufficient-data notes (eg "Storage trend: not enough data"). */
  insufficient: string[];
  /** Scopes actually scanned this refresh (real paths / labels). */
  scannedScopes: string[];
  lastRefreshAt: number | null;
  running: boolean;
  message: string | null;
  /** Recovery summary across the current insights (overlap-safe). */
  recovery: CopilotRecoverySummary;
  /** True when a vision provider is actually configured (honest state). */
  visionConfigured: boolean;
  /** Kinds the user asked to suppress persistently (explicit request only). */
  suppressedKinds: CopilotInsightKind[];
  activeInsightId: string | null;
  plan: CopilotActionPlan | null;
}

/** Result of resolving a natural-language Copilot command. */
export interface CopilotResponse {
  snapshot: CopilotSnapshot;
  /** What the renderer should do with the response. */
  action: 'none' | 'show_files' | 'approve' | 'explain' | 'clarify' | 'navigate';
  plan?: CopilotActionPlan;
  message: string | null;
  /** Real path for 'navigate' actions. */
  navigatePath?: string;
}

/** Context for NL resolution (real current state from the renderer). */
export interface CopilotContext {
  currentDir?: string;
  selectedFiles?: string[];
}

/** Validated input for creating the approved automation draft. */
export interface CopilotAutomationDraftInput {
  name: string;
  description?: string;
  scopeDir: string;
  /** Real trigger fields — day 0=Sunday..6=Saturday. */
  trigger: { kind: 'weekly'; day: number; at: string };
  action: 'analyze' | 'cleanup_report';
}
