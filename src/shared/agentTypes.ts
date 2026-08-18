import type { FileEntry } from './types';

// ---------------------------------------------------------------------------
// Agent status & lifecycle
// ---------------------------------------------------------------------------

/**
 * Lifecycle states the Agent Orchestrator can be in. The renderer mirrors this
 * through agent state events so the future UI can render the current phase.
 */
export type AgentStatus =
  | 'idle'
  | 'thinking'
  | 'planning'
  | 'awaiting_confirmation'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled';

/**
 * Risk classification for tools / plan steps. `read` tools never touch the
 * filesystem; `destructive` tools always require explicit user confirmation.
 * `critical` is used for bulk irreversible operations (delete many files) and
 * `blocked` for operations the engine refuses outright (system paths).
 */
export type RiskLevel = 'read' | 'low' | 'medium' | 'high' | 'critical' | 'destructive' | 'blocked';

export type ToolCategory = 'read' | 'analysis' | 'action' | 'system';

// ---------------------------------------------------------------------------
// Tool registry
// ---------------------------------------------------------------------------

export type ToolName =
  // Read / analysis
  | 'list_directory'
  | 'get_file_info'
  | 'search_files'
  | 'search_by_extension'
  | 'search_by_size'
  | 'search_by_date'
  | 'search_content'
  | 'get_folder_stats'
  | 'get_disk_usage'
  | 'find_duplicates'
  | 'find_large_files'
  | 'find_largest_folders'
  | 'find_old_files'
  | 'find_empty_folders'
  | 'preview_file'
  | 'get_recent_files'
  | 'find_cleanup_candidates'
  // Whole-PC search (aggregates across all accessible drives)
  | 'search_pc'
  | 'find_duplicates_pc'
  | 'find_empty_folders_pc'
  | 'find_largest_folders_pc'
  | 'find_cleanup_candidates_pc'
  // Actions
  | 'create_folder'
  | 'rename'
  | 'copy'
  | 'move'
  | 'delete'
  | 'duplicate'
  | 'open_file'
  | 'open_folder'
  // Phase 4: real file management
  | 'trash'
  | 'compress_zip'
  | 'extract_zip'
  | 'get_properties'
  | 'hash_file'
  | 'open_with'
  | 'create_shortcut'
  // Phase 5: Recycle Bin restore + inspection
  | 'restore'
  | 'restore_items'
  | 'list_recycle_bin'
  | 'empty_recycle_bin'
  // Phase 5.2: unified Share / Send To
  | 'share_send'
  // Phase 17: AI Vision
  | 'vision_analyze'
  // Phase 19: personal file memory
  | 'memory_add'
  | 'memory_list'
  | 'memory_remove'
  // Phase 21: automation draft → approval → schedule
  | 'create_automation'
  // System / navigation
  | 'list_drives'
  | 'get_home_directory'
  | 'resolve_path';

export interface ToolDefinition {
  name: ToolName;
  description: string;
  category: ToolCategory;
  risk: RiskLevel;
  /**
   * Human-readable argument spec so a future UI can render a form / tooltip.
   * `required` args must be present and correctly typed for execution.
   */
  argsSchema: { name: string; type: 'string' | 'string[]' | 'number' | 'boolean'; required: boolean; description: string }[];
}

export interface ToolCall {
  id: string;
  tool: ToolName;
  args: Record<string, unknown>;
}

export interface ToolResult {
  tool: ToolName;
  ok: boolean;
  data?: unknown;
  error?: string;
  durationMs: number;
  /**
   * Optional suggested recovery for a failed step (eg "the destination folder
   * is missing — create it?"). The orchestrator gates it behind a separate
   * confirmation before executing, then retries the failed step once.
   */
  recovery?: ToolRecovery;
}

/** A safe, confirmation-gated next step proposed after a tool failure. */
export interface ToolRecovery {
  tool: ToolName;
  args: Record<string, unknown>;
  label: string;
  description: string;
}

/**
 * Optional instruction attached to a plan step for the provider's follow-up
 * hook: once the step completes with results, the provider proposes a step
 * that operates on those results ("search then move", "organize"). Plain
 * serializable data — never functions — so it safely crosses IPC.
 */
export interface PlanFollowUp {
  kind: 'move_results' | 'organize';
  /** Tool the follow-up will invoke on the results. */
  tool: ToolName;
  risk: RiskLevel;
  label: string;
  description: string;
  /** Base args; the result paths are injected under `pathsKey`. */
  args: Record<string, unknown>;
  /** Arg key that receives the result paths ('sources' | 'paths'). */
  pathsKey: string;
}

// ---------------------------------------------------------------------------
// Action plans
// ---------------------------------------------------------------------------

export type PlanStepStatus =
  | 'pending'
  | 'running'
  | 'awaiting_confirmation'
  | 'approved'
  | 'denied'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'cancelled';

export interface AgentPlanStep {
  id: string;
  label: string;
  description: string;
  tool: ToolName;
  args: Record<string, unknown>;
  risk: RiskLevel;
  /** Hard safety gate — never auto-executed, regardless of plan source. */
  requiresConfirmation: boolean;
  affectedPaths: string[];
  status: PlanStepStatus;
  result?: ToolResult;
  /** When present, the provider proposes a follow-up step on this step's results. */
  followUp?: PlanFollowUp;
}

export interface AgentPlan {
  id: string;
  summary: string;
  /** Human-readable explanation of why this plan exists. */
  explanation: string;
  confidence: 'high' | 'medium' | 'low';
  steps: AgentPlanStep[];
  /** True when at least one step needs user confirmation. */
  requiresConfirmation: boolean;
  riskLevel: RiskLevel;
}

// ---------------------------------------------------------------------------
// Confirmation system
// ---------------------------------------------------------------------------

export interface ConfirmationStepInfo {
  stepId: string;
  label: string;
  tool: ToolName;
  affectedPaths: string[];
  reason: string;
}

export interface ConfirmationRequest {
  id: string;
  planId: string;
  summary: string;
  steps: ConfirmationStepInfo[];
  affectedCount: number;
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Requests / responses / errors
// ---------------------------------------------------------------------------

export interface AgentContext {
  /** Directory the user is currently looking at (for relative resolution). */
  currentDir?: string;
  /** Files the user has selected, if any. */
  selectedFiles?: string[];
  /** Drive the user is currently browsing (eg "C:\\"). */
  selectedDrive?: string;
  /** Available drives discovered at request time. */
  drives?: DriveInfo[];
  /** Text of the immediately preceding agent request (for follow-ups). */
  previousRequestText?: string;
  /** Human label of the previous request's search scope (for follow-ups). */
  previousScopeLabel?: string;
  /**
   * Real filesystem entries from the previous request's result set. Lets
   * follow-ups like "Move those to D:\\Archive" or "Open the largest one" act
   * on the previous results instead of rescanning. References only — never
   * copies or moves the originals.
   */
  previousResults?: FileEntry[];
}

// ---------------------------------------------------------------------------
// Search scope model
// ---------------------------------------------------------------------------

/**
 * Where an agent search/analysis should run. The parser infers this from
 * natural language; ambiguous requests prefer the narrower safe scope.
 */
export type SearchScopeType =
  | 'current_folder'
  | 'current_drive'
  | 'this_pc'
  | 'specific_drive'
  | 'specific_folder'
  | 'user_home'
  | 'custom_path';

export interface SearchScope {
  type: SearchScopeType;
  /** Resolved root directory when applicable (folder, drive root, home). */
  rootDir?: string;
  /** Drive letters included when type === 'this_pc'. */
  drives?: string[];
  /** Human label for display ("This PC", "C:", "Downloads", …). */
  label: string;
}

/** Human label for a scope type, used in result cards. */
export function scopeTypeLabel(type: SearchScopeType): string {
  switch (type) {
    case 'current_folder':
      return 'Current folder';
    case 'current_drive':
      return 'Current drive';
    case 'this_pc':
      return 'This PC';
    case 'specific_drive':
      return 'Specific drive';
    case 'specific_folder':
      return 'Specific folder';
    case 'user_home':
      return 'Home';
    case 'custom_path':
      return 'Custom path';
  }
}

export interface AgentRequest {
  id: string;
  /** Natural-language request text. */
  text: string;
  context?: AgentContext;
}

export interface AgentError {
  code: string;
  message: string;
  /** True when the user can retry by rephrasing / providing more input. */
  recoverable: boolean;
}

export interface AgentResponse {
  requestId: string;
  status: AgentStatus;
  message: string;
  plan?: AgentPlan;
  results?: ToolResult[];
  error?: AgentError;
  /** Outcome of the executed plan, when a plan ran. */
  execution?: ExecutionResult;
}

export interface ExecutionResult {
  planId: string;
  success: boolean;
  stepResults: ToolResult[];
  message: string;
}

// ---------------------------------------------------------------------------
// Execution HUD / event stream
// ---------------------------------------------------------------------------

export type AgentEventType =
  | 'agent_online'
  | 'thinking'
  | 'planning'
  | 'searching'
  | 'scanning'
  | 'analyzing'
  | 'tool_execution'
  | 'awaiting_confirmation'
  | 'executing'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'progress'
  | 'info'
  | 'error';

export interface AgentEvent {
  id: string;
  timestamp: number;
  type: AgentEventType;
  message: string;
  tool?: ToolName;
  /** 0-100 progress when available. */
  progress?: number;
  paths?: string[];
  status?: AgentStatus;
  /** True when a tool_execution / info event carried a successful result. */
  ok?: boolean;
  planId?: string;
  stepId?: string;
  confirmationId?: string;
  /** True for verification events. */
  verification?: boolean;
  data?: unknown;
}

// ---------------------------------------------------------------------------
// Session state (mirrored to the renderer)
// ---------------------------------------------------------------------------

export interface CompletedAction {
  label: string;
  tool: ToolName;
  result: ToolResult;
}

export interface AgentSessionState {
  status: AgentStatus;
  currentRequestId: string | null;
  currentRequestText: string | null;
  activePlan: AgentPlan | null;
  activeTool: ToolName | null;
  recentEvents: AgentEvent[];
  recentToolResults: ToolResult[];
  pendingConfirmation: ConfirmationRequest | null;
  errors: AgentError[];
  completedActions: CompletedAction[];
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// Multi-drive / "This PC" foundation
// ---------------------------------------------------------------------------

export interface DriveInfo {
  /** Single letter without colon, eg "C". */
  letter: string;
  /** Root path, eg "C:\\". */
  path: string;
  /** Display label, eg "C:". */
  label: string;
  available: boolean;
  /** Bytes. Absent when the drive is unavailable. */
  capacity?: number;
  used?: number;
  free?: number;
  kind?: 'fixed' | 'removable' | 'network' | 'unknown';
}

export interface DiskUsage {
  path: string;
  capacity: number;
  used: number;
  free: number;
  percentUsed: number;
}

// ---------------------------------------------------------------------------
// Filesystem intelligence
// ---------------------------------------------------------------------------

export interface FolderStats {
  path: string;
  totalSize: number;
  fileCount: number;
  dirCount: number;
  truncated: boolean;
}

export interface FolderSize {
  path: string;
  name: string;
  size: number;
  fileCount: number;
}

export interface DuplicateGroup {
  size: number;
  hash: string;
  files: FileEntry[];
  totalSize: number;
}

export interface FileTypeSlice {
  ext: string;
  count: number;
  size: number;
  percentage: number;
}

export interface ActivitySummary {
  /** Files modified in the last 24 hours. */
  last24h: number;
  /** Files modified in the last 7 days. */
  last7d: number;
  /** Files modified in the last 30 days. */
  last30d: number;
  /** Files older than 30 days. */
  older: number;
  totalFiles: number;
}

// ---------------------------------------------------------------------------
// AI Vision Mode foundation
// ---------------------------------------------------------------------------

export type VisionInputType = 'screenshot' | 'file_preview' | 'folder_visualization' | 'ui_state';

export interface VisionInput {
  type: VisionInputType;
  /** opaque payload; interpreted by a concrete vision provider */
  data: unknown;
}

/**
 * What a vision provider can actually analyze. A provider declares only the
 * capabilities it genuinely implements; the UI/agent use this for honest
 * capability discovery instead of assuming every provider sees everything.
 */
export type VisionCapability = 'image' | 'screenshot' | 'folder' | 'ui_state';

export interface VisionObservation {
  area: string;
  summary: string;
  details: unknown;
  confidence: number;
}

export interface VisionResult {
  available: boolean;
  configured: boolean;
  /**
   * Honest provider state: 'not_configured' when no provider exists,
   * 'ready' when one is configured, 'unavailable' when a provider exists but
   * cannot analyze this input, 'error' when the provider failed.
   */
  status: 'not_configured' | 'ready' | 'unavailable' | 'error';
  provider: string | null;
  /** Real capabilities of the active provider (empty when none). */
  capabilities?: VisionCapability[];
  observations?: VisionObservation[];
  error?: string;
}

// ---------------------------------------------------------------------------
// Filesystem visualization data model
// ---------------------------------------------------------------------------

export interface DriveVisualization {
  drive: DriveInfo;
  usage: DiskUsage | null;
}

export interface StorageVisualization {
  drives: DriveVisualization[];
  totalCapacity: number;
  totalUsed: number;
  totalFree: number;
}

/**
 * Honest storage trend: prediction values are only present once enough local
 * history exists — otherwise `unavailableReason` explains why.
 */
export interface StorageTrend {
  samples: number;
  growthPerDay: number | null;
  daysToLow: number | null;
  unavailableReason: string | null;
}

export interface FolderVisualization {
  root: string;
  totalSize: number;
  totalFiles: number;
  totalDirs: number;
  largestFolders: FolderSize[];
  largestFiles: FileEntry[];
  fileTypes: FileTypeSlice[];
  activity: ActivitySummary;
  truncated: boolean;
}

// ---------------------------------------------------------------------------
// Agent Search Results workspace
// ---------------------------------------------------------------------------

/**
 * How a completed agent search should be presented. `files`/`folders`/
 * `mixed` render as a virtual entry list; `duplicates` render grouped by
 * duplicate set; `analytical` renders metric rows.
 */
export type AgentResultType = 'files' | 'folders' | 'mixed' | 'duplicates' | 'analytical';

/**
 * Session-oriented virtual collection of references to REAL filesystem items
 * returned by an agent search/analysis. Never copies or moves the originals.
 */
export interface AgentResultCollection {
  id: string;
  /** Human title derived from the executed plan (eg "Search for .zip files"). */
  title: string;
  /** Original natural-language request. */
  query: string;
  /** Search scope actually used (root directory or "This PC …"). */
  scope: string;
  /** Typed scope for display / re-runs (CURRENT_FOLDER, THIS_PC, …). */
  scopeType?: SearchScopeType;
  /** Drive letters searched when scopeType === 'this_pc'. */
  searchedDrives?: string[];
  /** Drives that were skipped (access denied / unavailable). */
  skippedDrives?: string[];
  resultType: AgentResultType;
  /** Flat list of real path references (files and/or folders). */
  entries: FileEntry[];
  /** Present when resultType === 'duplicates'. */
  duplicateGroups?: DuplicateGroup[];
  /** Present when resultType === 'analytical' (label/value metric rows). */
  analytical?: { label: string; value: string }[];
  count: number;
  totalSize: number;
  /** Real total execution time of the producing tool steps. */
  durationMs: number;
  createdAt: number;
  // -------------------------------------------------------------------------
  // Honest search-completion state (whole-PC and scoped searches). These are
  // only ever set from REAL tool-result data — a search that stopped early is
  // never presented as a full scan.
  // -------------------------------------------------------------------------
  /** True only when every accessible location in the scope was scanned. */
  searchComplete?: boolean;
  /** True when the user cancelled the search mid-traversal. */
  searchCancelled?: boolean;
  /** True when a resource safety limit ended the traversal early. */
  searchTruncated?: boolean;
  /** Locations that could not be read during the traversal. */
  inaccessibleCount?: number;
  /** REAL total matches found (may exceed the entries shown). */
  totalMatches?: number;
}

// ---------------------------------------------------------------------------
// Re-exported helpers for renderer convenience
// ---------------------------------------------------------------------------

/** Short human label for a drive ("C:", "D:") or "Unavailable". */
export function driveLabel(d: DriveInfo): string {
  return d.available ? d.label : `${d.label} (unavailable)`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = bytes;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}
