import type {
  AgentEvent,
  AgentRequest,
  AgentResponse,
  AgentSessionState,
  DriveInfo,
  DuplicateGroup,
  FolderVisualization,
  StorageVisualization,
  VisionInput,
  VisionResult
} from './agentTypes';

export type EntryKind = 'file' | 'directory';

export interface FileEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number;
  modified: number;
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

  readPreview(path: string): Promise<OperationResult<PreviewData>>;
  search(options: SearchOptions): Promise<OperationResult<SearchResult>>;
  analyzeDirectory(path: string): Promise<OperationResult<AnalyticsResult>>;
  findCleanupCandidates(path: string): Promise<OperationResult<CleanupResult>>;

  loadFavorites(): Promise<OperationResult<string[]>>;
  saveFavorites(favorites: string[]): Promise<OperationResult>;
  loadSettings(): Promise<OperationResult<AppSettings>>;
  saveSettings(settings: AppSettings): Promise<OperationResult>;

  watchDirectory(path: string): Promise<OperationResult>;
  unwatchDirectory(path: string): Promise<OperationResult>;
  onDirectoryChanged(cb: (payload: { path: string }) => void): () => void;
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
  query: string;
  /** filter by extension without dot (eg "txt"); empty = any. */
  ext?: string;
  /** limit results. */
  limit?: number;
  /** include files. default true. */
  includeFiles?: boolean;
  /** include directories. default false. */
  includeDirs?: boolean;
  /** max recursion depth. default 6. */
  maxDepth?: number;
}

export interface SearchResult {
  query: string;
  rootDir: string;
  matches: FileEntry[];
  totalFound: number;
  truncated: boolean;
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
}
