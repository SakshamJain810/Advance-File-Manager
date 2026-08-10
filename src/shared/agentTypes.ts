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
 */
export type RiskLevel = 'read' | 'low' | 'medium' | 'high' | 'destructive';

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
  // Actions
  | 'create_folder'
  | 'rename'
  | 'copy'
  | 'move'
  | 'delete'
  | 'duplicate'
  | 'open_file'
  | 'open_folder'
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

export interface VisionObservation {
  area: string;
  summary: string;
  details: unknown;
  confidence: number;
}

export interface VisionResult {
  available: boolean;
  configured: boolean;
  status: 'not_configured' | 'ready' | 'error';
  provider: string | null;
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
  /** Search scope actually used (root directory). */
  scope: string;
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
