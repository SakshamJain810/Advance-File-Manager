import { getBridge } from '../bridge/filesystemBridge';
import type {
  AnalyticsResult,
  AppSettings,
  CleanupResult,
  FileEntry,
  OperationResult,
  PreviewData,
  SearchOptions,
  SearchResult
} from '../../shared/types';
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
} from '../../shared/agentTypes';

export const filesystemService = {
  listDirectory(dir: string): Promise<OperationResult<FileEntry[]>> {
    return getBridge().listDirectory(dir);
  },
  getHomeDirectory(): Promise<OperationResult<string>> {
    return getBridge().getHomeDirectory();
  },
  renameEntry(p: string, newName: string): Promise<OperationResult<string>> {
    return getBridge().renameEntry(p, newName);
  },
  copyEntries(sources: string[], destDir: string) {
    return getBridge().copyEntries(sources, destDir);
  },
  moveEntries(sources: string[], destDir: string) {
    return getBridge().moveEntries(sources, destDir);
  },
  deleteEntries(paths: string[]) {
    return getBridge().deleteEntries(paths);
  },
  duplicateEntries(paths: string[]) {
    return getBridge().duplicateEntries(paths);
  },
  listDrives(): Promise<OperationResult<string[]>> {
    return getBridge().listDrives();
  },
  getDrives(): Promise<OperationResult<DriveInfo[]>> {
    return getBridge().getDrives();
  },
  startFileDrag(paths: string[]): void {
    getBridge().startFileDrag(paths);
  },
  openPath(path: string): Promise<OperationResult> {
    return getBridge().openPath(path);
  },
  // ---------- Agent foundation ----------
  agentRequest(request: AgentRequest): Promise<OperationResult<AgentResponse>> {
    return getBridge().agentRequest(request);
  },
  agentConfirm(confirmationId: string, approved: boolean): Promise<OperationResult> {
    return getBridge().agentConfirm(confirmationId, approved);
  },
  agentCancel(): Promise<OperationResult> {
    return getBridge().agentCancel();
  },
  agentGetState(): Promise<OperationResult<AgentSessionState>> {
    return getBridge().agentGetState();
  },
  onAgentEvent(cb: (event: AgentEvent) => void): () => void {
    return getBridge().onAgentEvent(cb);
  },
  onAgentState(cb: (state: AgentSessionState) => void): () => void {
    return getBridge().onAgentState(cb);
  },
  agentVisionStatus(): Promise<OperationResult<VisionResult>> {
    return getBridge().agentVisionStatus();
  },
  agentVisionAnalyze(input: VisionInput): Promise<OperationResult<VisionResult>> {
    return getBridge().agentVisionAnalyze(input);
  },
  agentStorageVisualization(): Promise<OperationResult<StorageVisualization>> {
    return getBridge().agentStorageVisualization();
  },
  agentFolderVisualization(dir: string): Promise<OperationResult<FolderVisualization>> {
    return getBridge().agentFolderVisualization(dir);
  },
  findDuplicateCandidates(dir: string): Promise<OperationResult<DuplicateGroup[]>> {
    return getBridge().findDuplicateCandidates(dir);
  },
  readPreview(p: string): Promise<OperationResult<PreviewData>> {
    return getBridge().readPreview(p);
  },
  search(options: SearchOptions): Promise<OperationResult<SearchResult>> {
    return getBridge().search(options);
  },
  analyzeDirectory(dir: string): Promise<OperationResult<AnalyticsResult>> {
    return getBridge().analyzeDirectory(dir);
  },
  findCleanupCandidates(dir: string): Promise<OperationResult<CleanupResult>> {
    return getBridge().findCleanupCandidates(dir);
  },
  loadFavorites(): Promise<OperationResult<string[]>> {
    return getBridge().loadFavorites();
  },
  saveFavorites(favorites: string[]): Promise<OperationResult> {
    return getBridge().saveFavorites(favorites);
  },
  loadSettings(): Promise<OperationResult<AppSettings>> {
    return getBridge().loadSettings();
  },
  saveSettings(settings: AppSettings): Promise<OperationResult> {
    return getBridge().saveSettings(settings);
  },
  watchDirectory(dir: string): Promise<OperationResult> {
    return getBridge().watchDirectory(dir);
  },
  unwatchDirectory(dir: string): Promise<OperationResult> {
    return getBridge().unwatchDirectory(dir);
  },
  onDirectoryChanged(cb: (payload: { path: string }) => void): () => void {
    return getBridge().onDirectoryChanged(cb);
  }
};
