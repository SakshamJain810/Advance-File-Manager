import type {
  AgentEvent,
  AgentRequest,
  AgentResponse,
  AgentSessionState,
  DriveInfo,
  DuplicateGroup,
  FolderVisualization,
  StorageVisualization,
  StorageTrend,
  VisionInput,
  VisionResult
} from './agentTypes';
import type { ShareDiscoverResponse, ShareExecutionResult } from './shareTypes';
import type { SystemMetrics } from './systemMetrics';import type { CopilotActionPlan,
  CopilotAutomationDraftInput,
  CopilotContext,
  CopilotInsightKind,
  CopilotResponse,
  CopilotSnapshot
} from './copilotTypes';
import type { AIProviderConfig, AIProviderDefaults, AIProviderSaveInput, AIProviderStatus, AIConnectionTestResult, AIModelInfo } from './providerTypes';
import type { VaultBatchResult, VaultChangePasswordRequest, VaultItem, VaultLockRequest, VaultSettings, VaultStatus, VaultUnlockRequest } from './vaultTypes';

export type EntryKind = 'file' | 'directory';

export interface FileEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number;
  modified: number;
  /** Creation time (real where the OS provides it). */
  created?: number;
  /** Last access time (real where the OS provides it). */
  accessed?: number;
  /** True when the entry has the Windows hidden attribute (when known). */
  hidden?: boolean;
  /** Optional "why this matched" note (content search, cleanup reason, etc). */
  note?: string;
  /**
   * True for a VAULT PLACEHOLDER — a synthetic entry the main process injects
   * into a folder listing to represent an item that is currently locked in the
   * secure vault. The real item is not on disk; only safe metadata is shown.
   * Locked placeholders reject all content operations until unlocked.
   */
  locked?: boolean;
}

export type ClipboardOperation = 'copy' | 'cut';

export interface ClipboardState {
  operation: ClipboardOperation | null;
  paths: string[];
}

export interface OperationResult<T = void> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface PasteResult {
  pasted: string[];
}

export interface DuplicateResult {
  created: string[];
}

export interface FilesystemBridge {
  listDirectory(path: string): Promise<OperationResult<FileEntry[]>>;
  getHomeDirectory(): Promise<OperationResult<string>>;
  renameEntry(path: string, newName: string): Promise<OperationResult<string>>;
  copyEntries(sources: string[], destinationDir: string): Promise<OperationResult<PasteResult>>;
  moveEntries(sources: string[], destinationDir: string): Promise<OperationResult<PasteResult>>;
  deleteEntries(paths: string[]): Promise<OperationResult>;
  duplicateEntries(paths: string[]): Promise<OperationResult<DuplicateResult>>;
  listDrives(): Promise<OperationResult<string[]>>;
  getDrives(): Promise<OperationResult<DriveInfo[]>>;
  startFileDrag(paths: string[]): void;
  /** Open a path with the OS default application ('' result = success). */
  openPath(path: string): Promise<OperationResult>;

  // ---------- Agent foundation ----------
  agentRequest(request: AgentRequest): Promise<OperationResult<AgentResponse>>;
  agentConfirm(confirmationId: string, approved: boolean): Promise<OperationResult>;
  agentCancel(): Promise<OperationResult>;
  agentGetState(): Promise<OperationResult<AgentSessionState>>;
  onAgentEvent(cb: (event: AgentEvent) => void): () => void;
  onAgentState(cb: (state: AgentSessionState) => void): () => void;

  // ---------- Vision / visualization foundation ----------
  agentVisionStatus(): Promise<OperationResult<VisionResult>>;
  agentVisionAnalyze(input: VisionInput): Promise<OperationResult<VisionResult>>;
  agentStorageVisualization(): Promise<OperationResult<StorageVisualization>>;
  agentFolderVisualization(dir: string): Promise<OperationResult<FolderVisualization>>;
  findDuplicateCandidates(dir: string): Promise<OperationResult<DuplicateGroup[]>>;
  agentStorageTrend(): Promise<OperationResult<StorageTrend>>;
  agentRecordStorageSample(): Promise<OperationResult>;

  // ---------- Real system metrics (HUD) ----------
  getSystemMetrics(): Promise<OperationResult<SystemMetrics>>;
  onSystemMetrics(cb: (metrics: SystemMetrics) => void): () => void;

  // ---------- Phase 4: Explorer parity operations ----------
  openWith(path: string): Promise<OperationResult>;
  trashEntries(paths: string[]): Promise<OperationResult<{ moved: string[]; failed: { path: string; error: string }[] }>>;
  checkPasteConflicts(sources: string[], destDir: string): Promise<OperationResult<PasteConflictReport>>;
  copyEntriesWithStrategy(sources: string[], destDir: string, strategy: ConflictStrategy): Promise<OperationResult<PasteResult>>;
  moveEntriesWithStrategy(sources: string[], destDir: string, strategy: ConflictStrategy): Promise<OperationResult<PasteResult>>;
  getFileProperties(path: string): Promise<OperationResult<FileProperties>>;
  hashFile(path: string): Promise<OperationResult<string>>;
  createShortcut(targetPath: string, destDir: string, name: string): Promise<OperationResult<{ created: string }>>;
  createFolder(parent: string, name: string): Promise<OperationResult<string>>;
  /** Create an empty file in `parent`; validates the name and never overwrites. */
  createFile(parent: string, name: string): Promise<OperationResult<string>>;
  /**
   * Copy the relative paths of `paths` from `rootDir` to the clipboard (one
   * per line, Windows separators). Items outside the root fall back to their
   * absolute path. Returns the copied lines.
   */
  copyRelativePaths(rootDir: string, paths: string[]): Promise<OperationResult<string[]>>;
  compressZip(sources: string[], destZip: string): Promise<OperationResult<string>>;
  extractZip(zipPath: string, destDir: string): Promise<OperationResult<{ extracted: number; skipped: string[] }>>;
  listRecycleBin(): Promise<OperationResult<RecycleBinItem[]>>;
  restoreRecycleBin(name: string, originalPath?: string): Promise<OperationResult>;
  emptyRecycleBin(): Promise<OperationResult>;

  readPreview(path: string): Promise<OperationResult<PreviewData>>;
  /** Real thumbnail data URL for raster images; null when unavailable. */
  getThumbnail(path: string): Promise<OperationResult<{ dataUrl: string } | null>>;
  /** Unified Share / Send To: discover ALL real destinations. */
  shareDiscover(forceRefresh?: boolean): Promise<OperationResult<ShareDiscoverResponse>>;
  /** Execute a destination with the selected real paths. */
  shareExecute(destinationId: string, paths: string[]): Promise<OperationResult<ShareExecutionResult>>;
  /** Real network computers/shares (empty when none available). */
  discoverNetwork(): Promise<OperationResult<NetworkLocation[]>>;
  /** Real OneDrive root(s) of the current user (empty when none configured). */
  getOneDriveLocations(): Promise<OperationResult<OneDriveRoot[]>>;
  search(options: SearchOptions): Promise<OperationResult<SearchResult>>;
  /** Abort the in-flight plain search; partial results return with cancelled=true. */
  searchCancel(): Promise<OperationResult<boolean>>;
  // ---------- Phase 8: content/text search ----------
  contentSearch(query: string): Promise<OperationResult<ContentSearchResult>>;
  contentIndexStatus(): Promise<OperationResult<ContentIndexStats>>;
  contentIndexRebuild(dir: string): Promise<OperationResult<ContentIndexStats>>;
  contentIndexClear(): Promise<OperationResult>;
  // ---------- Phase 18: provider registry ----------
  providerList(): Promise<OperationResult<ProviderDefinition[]>>;
  // ---------- Phase 19: personal file memory ----------
  memoryList(): Promise<OperationResult<FileMemoryEntry[]>>;
  memoryAdd(input: { type: string; label: string; path?: string | null; note?: string }): Promise<OperationResult<FileMemoryEntry>>;
  memoryUpdate(id: string, patch: { label?: string; path?: string | null; note?: string; disabled?: boolean }): Promise<OperationResult<FileMemoryEntry>>;
  memoryRemove(id: string): Promise<OperationResult>;
  memoryClear(): Promise<OperationResult>;
  /** Re-verify every memory path against the real filesystem and return fresh entries. */
  memoryVerify(): Promise<OperationResult<FileMemoryEntry[]>>;
  // ---------- Phase 14: automation ----------
  automationList(): Promise<OperationResult<AutomationTask[]>>;
  automationCreate(input: AutomationCreateInput): Promise<OperationResult<AutomationTask>>;
  automationUpdate(id: string, patch: Partial<Pick<AutomationTask, 'enabled' | 'trigger' | 'action' | 'scopeDir' | 'policy' | 'name' | 'description'>>): Promise<OperationResult<AutomationTask>>;
  automationDelete(id: string): Promise<OperationResult>;
  automationRun(id: string): Promise<OperationResult<AutomationRunResult>>;
  automationTick(): Promise<OperationResult<AutomationRunResult[]>>;
  onAutomationEvent(cb: (result: AutomationRunResult) => void): () => void;
  analyzeDirectory(path: string): Promise<OperationResult<AnalyticsResult>>;
  findCleanupCandidates(path: string): Promise<OperationResult<CleanupResult>>;

  loadFavorites(): Promise<OperationResult<string[]>>;
  saveFavorites(favorites: string[]): Promise<OperationResult>;
  loadSettings(): Promise<OperationResult<AppSettings>>;
  saveSettings(settings: AppSettings): Promise<OperationResult>;
  copyText(text: string): Promise<OperationResult>;

  watchDirectory(path: string): Promise<OperationResult>;
  unwatchDirectory(path: string): Promise<OperationResult>;
  onDirectoryChanged(cb: (payload: { path: string }) => void): () => void;
  // ---------- Phase 20: Copilot ----------
  copilotRefresh(): Promise<OperationResult<CopilotSnapshot>>;
  copilotGetState(): Promise<OperationResult<CopilotSnapshot>>;
  copilotReview(insightId: string): Promise<OperationResult<CopilotActionPlan | null>>;
  copilotRespond(payload: { text: string; context: CopilotContext }): Promise<OperationResult<CopilotResponse>>;
  copilotDismiss(insightId: string): Promise<OperationResult<CopilotSnapshot>>;
  copilotIgnoreKind(kind: CopilotInsightKind): Promise<OperationResult<CopilotSnapshot>>;
  copilotRestoreKind(kind: CopilotInsightKind): Promise<OperationResult<CopilotSnapshot>>;
  copilotCreateAutomation(draft: CopilotAutomationDraftInput): Promise<OperationResult<AutomationTask>>;

  // ---------- AI Provider configuration ----------
  aiProviderStatus(): Promise<OperationResult<AIProviderStatus>>;
  aiProviderListModels(providerId: string, baseUrl: string | null): Promise<OperationResult<AIModelInfo[]>>;
  aiProviderTestConnection(providerId: string, baseUrl: string | null, apiKey: string): Promise<OperationResult<AIConnectionTestResult>>;
  aiProviderSave(input: AIProviderSaveInput): Promise<OperationResult<AIProviderConfig>>;
  aiProviderSetActive(providerId: string | null): Promise<OperationResult<AIProviderStatus>>;
  aiProviderSetDefaults(defaults: AIProviderDefaults): Promise<OperationResult<AIProviderStatus>>;
  aiProviderClearKey(providerId: string): Promise<OperationResult<AIProviderStatus>>;

  // ---------- Secure Vault ----------
  vaultStatus(): Promise<OperationResult<VaultStatus>>;
  vaultList(): Promise<OperationResult<VaultItem[]>>;
  vaultLock(request: VaultLockRequest): Promise<OperationResult<VaultBatchResult>>;
  vaultUnlock(request: VaultUnlockRequest): Promise<OperationResult<VaultBatchResult>>;
  vaultAuthenticate(password: string): Promise<OperationResult<{ authenticated: boolean }>>;
  vaultSettings(): Promise<OperationResult<VaultSettings>>;
  vaultSaveSettings(settings: VaultSettings): Promise<OperationResult<VaultSettings>>;
  vaultChangePassword(request: VaultChangePasswordRequest): Promise<OperationResult<VaultStatus>>;
  vaultResetEmpty(): Promise<OperationResult<VaultStatus>>;
}

export interface PreviewData {
  path: string;
  name: string;
  kind: EntryKind;
  size: number;
  modified: number;
  /** 'text' | 'image' | 'none' */
  previewKind: 'text' | 'image' | 'none';
  /** UTF-8 text content for text previews. */
  text?: string;
  /** data URL for image previews. */
  dataUrl?: string;
  /** true when content was truncated. */
  truncated?: boolean;
  /** short reason when previewKind is 'none'. */
  unsupportedReason?: string;
}

export interface SearchOptions {
  /** root directory to search; empty string = home directory. */
  rootDir: string;
  /**
   * Multiple roots to search in one traversal (eg every drive + OneDrive for
   * a "This PC" scan). When present, the traversal walks all roots with a
   * SHARED realpath-keyed visited set, so junction aliases and overlapping
   * roots (eg C:\ and C:\Users\<user>\OneDrive) are never double-counted.
   */
  roots?: string[];
  query: string;
  /** filter by extension without dot (eg "txt"); empty = any. */
  ext?: string;
  /** minimum file size in bytes (inclusive). */
  minSize?: number;
  /** maximum file size in bytes (inclusive). */
  maxSize?: number;
  /** only files modified at/after this timestamp (ms). */
  minModified?: number;
  /** only files modified at/before this timestamp (ms). */
  maxModified?: number;
  /**
   * Display cap: at most this many matches are returned (best-ranked first).
   * The traversal itself is NOT stopped by the limit — every matching entry
   * in the completed scope is counted, and `totalFound`/`hasMore` report the
   * real totals so the UI can say "Showing 200 of 4,832 matches".
   */
  limit?: number;
  /** include files. default true. */
  includeFiles?: boolean;
  /** include directories. default false. */
  includeDirs?: boolean;
  /**
   * Max nesting depth. Default 32 (64 for exact-filename / multi-root
   * searches). This is a documented safety cap, not the mechanism — traversal
   * is a controlled work queue that drains until the whole scope is covered.
   */
  maxDepth?: number;
  /**
   * Resource safety limit: max filesystem entries (files + dirs) examined.
   * Default 1,000,000 (5,000,000 for exact-filename / multi-root searches).
   * When reached the traversal stops early and the result is reported
   * honestly as truncated/incomplete — never silently complete.
   */
  visitBudget?: number;
  /**
   * Bounded worker concurrency for directory enumeration. Default 16.
   * A controlled queue processes directories with this many concurrent
   * readdir/stat operations so the filesystem is never overwhelmed.
   */
  concurrency?: number;
}

export interface SearchResult {
  query: string;
  /** Primary root (or the first root when `roots` was used). */
  rootDir: string;
  /** Every root the traversal attempted (drives + OneDrive for This PC). */
  roots: string[];
  /** Best-ranked matches, capped at `limit`. */
  matches: FileEntry[];
  /**
   * REAL total of matching entries found across the searched scope — never
   * the capped display count.
   */
  totalFound: number;
  /** True when more matches exist than were returned (totalFound > matches.length). */
  hasMore: boolean;
  /** True when a resource safety limit (visitBudget / maxDepth) ended the traversal early. */
  truncated: boolean;
  /**
   * True only when every accessible location in the scope was scanned:
   * queue drained, no resource limit hit, not cancelled, and no inaccessible
   * location was encountered. A search is NEVER reported complete when it
   * actually stopped early or skipped locations.
   */
  complete: boolean;
  /** True when the user cancelled the search mid-traversal. */
  cancelled: boolean;
  /** Directories that could not be read (permissions, disconnected drives). */
  inaccessibleCount: number;
  /** Filesystem entries examined (files + dirs). */
  scannedItems: number;
  /** Directories enumerated. */
  scannedDirs: number;
}

// ---------------------------------------------------------------------------
// Phase 14: automation
// ---------------------------------------------------------------------------

export type AutomationTrigger =
  | { kind: 'daily'; at: string }
  | { kind: 'weekly'; day: number; at: string }
  | { kind: 'monthly'; dayOfMonth: number; at: string }
  | { kind: 'storage_threshold'; drive: string; percent: number };

export type AutomationActionKind =
  | 'analyze'
  | 'cleanup_report'
  | 'find_duplicates'
  | 'large_files_report';

export interface AutomationTask {
  id: string;
  name: string;
  description: string;
  trigger: AutomationTrigger;
  action: AutomationActionKind;
  scopeDir: string;
  enabled: boolean;
  policy: 'report_only' | 'propose_actions';
  createdAt: number;
  lastRun: number | null;
  lastStatus: 'ok' | 'failed' | null;
  lastOutcome: string | null;
  runCount: number;
}

export interface AutomationRunResult {
  taskId: string;
  taskName: string;
  status: 'ok' | 'failed';
  summary: string;
  detail: Record<string, unknown>;
  ranAt: number;
}

export interface AutomationCreateInput {
  name: string;
  description?: string;
  trigger: AutomationTrigger;
  action: AutomationActionKind;
  scopeDir: string;
  policy?: 'report_only' | 'propose_actions';
}

// ---------------------------------------------------------------------------
// Phase 18: provider registry
// ---------------------------------------------------------------------------

export type ProviderKind =
  | 'filesystem'
  | 'windows'
  | 'search'
  | 'ai'
  | 'vision'
  | 'cloud'
  | 'network'
  | 'share'
  | 'automation'
  | 'content';

export type ProviderCapability =
  | 'list'
  | 'search'
  | 'open'
  | 'copy'
  | 'move'
  | 'rename'
  | 'delete'
  | 'share'
  | 'stream'
  | 'hash'
  | 'preview'
  | 'read'
  | 'write';

export interface ProviderDefinition {
  id: string;
  name: string;
  kind: ProviderKind;
  capabilities: ProviderCapability[];
  configured: boolean;
  unavailableReason?: string;
  read: boolean;
  write: boolean;
  requiresAuth?: boolean;
  meta?: Record<string, string>;
}

import type { FileMemoryEntry } from './memoryTypes';

// ---------------------------------------------------------------------------
// Phase 8: content/text search
// ---------------------------------------------------------------------------

/** A content-search hit: a real file whose extracted text matched the query. */
export interface ContentMatch extends FileEntry {
  /** The query terms found in the file's content (why it matched). */
  matchedTerms: string[];
  /** Short excerpt around the first match. */
  snippet: string;
}

export interface ContentSearchResult {
  query: string;
  matches: ContentMatch[];
  totalFound: number;
  /** Number of files currently in the local index. */
  indexSize: number;
  truncated: boolean;
}

export interface ContentIndexStats {
  files: number;
  bytes: number;
  roots: string[];
  version: number;
  updatedAt: number;
  extractable: number;
}

export interface AnalyticsResult {
  rootDir: string;
  totalFiles: number;
  totalDirs: number;
  totalSize: number;
  byExtension: { ext: string; count: number; size: number }[];
  largestFiles: FileEntry[];
  recentFiles: FileEntry[];
  truncated: boolean;
}

export interface CleanupCandidate {
  path: string;
  name: string;
  size: number;
  modified: number;
  category: 'large' | 'temp' | 'old' | 'empty-dir';
  reason: string;
}

export interface CleanupResult {
  rootDir: string;
  candidates: CleanupCandidate[];
  truncated: boolean;
}

export interface AppSettings {
  showPreviewPanel: boolean;
  startupLocation: 'home' | 'last';
  lastDirectory: string | null;
  confirmDelete: boolean;
  /** When false, entries with the hidden attribute are filtered from listings. */
  showHiddenFiles: boolean;
  /** When false, file extensions are hidden in the UI (display only). */
  showFileExtensions: boolean;
}

export type ConflictStrategy = 'keep-both' | 'replace' | 'skip' | 'cancel';

export interface PasteConflict {
  source: string;
  /** Destination path that already exists. */
  dest: string;
  name: string;
}

export interface PasteConflictReport {
  conflicts: PasteConflict[];
  /** Paths that will be skipped because they are already in the destination. */
  noops: string[];
}

/** Real file/folder properties for the Properties surface. */
export interface FileProperties {
  path: string;
  name: string;
  kind: EntryKind;
  size: number;
  extension: string;
  created: number | null;
  modified: number | null;
  accessed: number | null;
  attributes: string[];
  owner: string | null;
  readable: boolean;
  writable: boolean;
  /** For folders: item count (capped scan). */
  itemCount: number | null;
  itemScanTruncated: boolean;
}

export interface SendToDestination {
  /** Display name without the .lnk extension. */
  name: string;
  /** Absolute path of the .lnk inside the SendTo folder. */
  lnkPath: string;
}

export interface NetworkLocation {
  name: string;
  /** UNC path when the OS reports one (\\COMPUTER or \\COMPUTER\share). */
  path: string;
}

/** A real OneDrive root of the current Windows user (never hardcoded). */
export interface OneDriveRoot {
  /** Display name (eg "OneDrive", "OneDrive – Organization", or a real account name). */
  name: string;
  /** Absolute filesystem path of the OneDrive root (real, existing). */
  path: string;
}

/** An item currently in the Windows Recycle Bin (real data). */
export interface RecycleBinItem {
  name: string;
  /** The folder the item was deleted from (details column 1), not the physical $R path. */
  originalPath: string;
  size: number;
  /** When the item was deleted (real, when the OS provides it). */
  dateDeleted: number | null;
  isFolder: boolean;
}
