import { getBridge } from '../bridge/filesystemBridge';
import type {
  AnalyticsResult,
  AppSettings,
  CleanupResult,
  ConflictStrategy,
  FileEntry,
  FileProperties,
  OperationResult,
  PasteConflictReport,
  PasteResult,
  PreviewData,
  RecycleBinItem,
  SearchOptions,
  SearchResult,
  NetworkLocation,
  OneDriveRoot,
  ContentSearchResult,
  ContentIndexStats,
  ProviderDefinition,
  AutomationTask,
  AutomationCreateInput,
  AutomationRunResult
} from '../../shared/types';
import type { FileMemoryEntry } from '../../shared/memoryTypes';
import type {
  CopilotActionPlan,
  CopilotAutomationDraftInput,
  CopilotContext,
  CopilotInsightKind,
  CopilotResponse,
  CopilotSnapshot
} from '../../shared/copilotTypes';
import type {
  AgentEvent,
  AgentRequest,
  AgentResponse,
  AgentSessionState,
  DriveInfo,
  DuplicateGroup,
  FolderVisualization,
  StorageTrend,
  StorageVisualization,
  VisionInput,
  VisionResult
} from '../../shared/agentTypes';
import type { ShareDiscoverResponse, ShareExecutionResult } from '../../shared/shareTypes';
import type { SystemMetrics } from '../../shared/systemMetrics';
import type {
  AIProviderConfig,
  AIProviderDefaults,
  AIProviderSaveInput,
  AIProviderStatus,
  AIConnectionTestResult,
  AIModelInfo
} from '../../shared/providerTypes';
import type { VaultBatchResult, VaultChangePasswordRequest, VaultItem, VaultLockRequest, VaultSettings, VaultStatus, VaultUnlockRequest } from '../../shared/vaultTypes';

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
  // ---------- Phase 4: Explorer parity operations ----------
  openWith(path: string): Promise<OperationResult> {
    return getBridge().openWith(path);
  },
  trashEntries(paths: string[]): Promise<OperationResult<{ moved: string[]; failed: { path: string; error: string }[] }>> {
    return getBridge().trashEntries(paths);
  },
  checkPasteConflicts(sources: string[], destDir: string): Promise<OperationResult<PasteConflictReport>> {
    return getBridge().checkPasteConflicts(sources, destDir);
  },
  copyEntriesWithStrategy(sources: string[], destDir: string, strategy: ConflictStrategy): Promise<OperationResult<PasteResult>> {
    return getBridge().copyEntriesWithStrategy(sources, destDir, strategy);
  },
  moveEntriesWithStrategy(sources: string[], destDir: string, strategy: ConflictStrategy): Promise<OperationResult<PasteResult>> {
    return getBridge().moveEntriesWithStrategy(sources, destDir, strategy);
  },
  getFileProperties(path: string): Promise<OperationResult<FileProperties>> {
    return getBridge().getFileProperties(path);
  },
  hashFile(path: string): Promise<OperationResult<string>> {
    return getBridge().hashFile(path);
  },
  createShortcut(targetPath: string, destDir: string, name: string): Promise<OperationResult<{ created: string }>> {
    return getBridge().createShortcut(targetPath, destDir, name);
  },
  createFolder(parent: string, name: string): Promise<OperationResult<string>> {
    return getBridge().createFolder(parent, name);
  },
  createFile(parent: string, name: string): Promise<OperationResult<string>> {
    return getBridge().createFile(parent, name);
  },
  copyRelativePaths(rootDir: string, paths: string[]): Promise<OperationResult<string[]>> {
    return getBridge().copyRelativePaths(rootDir, paths);
  },
  compressZip(sources: string[], destZip: string): Promise<OperationResult<string>> {
    return getBridge().compressZip(sources, destZip);
  },
  extractZip(zipPath: string, destDir: string): Promise<OperationResult<{ extracted: number; skipped: string[] }>> {
    return getBridge().extractZip(zipPath, destDir);
  },
  listRecycleBin(): Promise<OperationResult<RecycleBinItem[]>> {
    return getBridge().listRecycleBin();
  },
  restoreRecycleBin(name: string, originalPath?: string): Promise<OperationResult> {
    return getBridge().restoreRecycleBin(name, originalPath);
  },
  emptyRecycleBin(): Promise<OperationResult> {
    return getBridge().emptyRecycleBin();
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
  agentStorageTrend(): Promise<OperationResult<StorageTrend>> {
    return getBridge().agentStorageTrend();
  },
  agentRecordStorageSample(): Promise<OperationResult> {
    return getBridge().agentRecordStorageSample();
  },
  getSystemMetrics(): Promise<OperationResult<SystemMetrics>> {
    return getBridge().getSystemMetrics();
  },
  onSystemMetrics(cb: (metrics: SystemMetrics) => void): () => void {
    return getBridge().onSystemMetrics(cb);
  },
  readPreview(p: string): Promise<OperationResult<PreviewData>> {
    return getBridge().readPreview(p);
  },
  getThumbnail(p: string): Promise<OperationResult<{ dataUrl: string } | null>> {
    return getBridge().getThumbnail(p);
  },
  shareDiscover(forceRefresh = false): Promise<OperationResult<ShareDiscoverResponse>> {
    return getBridge().shareDiscover(forceRefresh);
  },
  shareExecute(destinationId: string, paths: string[]): Promise<OperationResult<ShareExecutionResult>> {
    return getBridge().shareExecute(destinationId, paths);
  },
  discoverNetwork(): Promise<OperationResult<NetworkLocation[]>> {
    return getBridge().discoverNetwork();
  },
  getOneDriveLocations(): Promise<OperationResult<OneDriveRoot[]>> {
    return getBridge().getOneDriveLocations();
  },
  search(options: SearchOptions): Promise<OperationResult<SearchResult>> {
    return getBridge().search(options);
  },
  /** Abort the in-flight plain search; partial results return with cancelled=true. */
  searchCancel(): Promise<OperationResult<boolean>> {
    return getBridge().searchCancel();
  },
  // ---------- Phase 8: content/text search ----------
  contentSearch(query: string): Promise<OperationResult<ContentSearchResult>> {
    return getBridge().contentSearch(query);
  },
  contentIndexStatus(): Promise<OperationResult<ContentIndexStats>> {
    return getBridge().contentIndexStatus();
  },
  contentIndexRebuild(dir: string): Promise<OperationResult<ContentIndexStats>> {
    return getBridge().contentIndexRebuild(dir);
  },
  contentIndexClear(): Promise<OperationResult> {
    return getBridge().contentIndexClear();
  },
  // ---------- Phase 18: provider registry ----------
  providerList(): Promise<OperationResult<ProviderDefinition[]>> {
    return getBridge().providerList();
  },
  // ---------- Phase 19: personal file memory ----------
  memoryList(): Promise<OperationResult<FileMemoryEntry[]>> {
    return getBridge().memoryList();
  },
  memoryAdd(input: { type: string; label: string; path?: string | null; note?: string }): Promise<OperationResult<FileMemoryEntry>> {
    return getBridge().memoryAdd(input);
  },
  memoryUpdate(id: string, patch: { label?: string; path?: string | null; note?: string; disabled?: boolean }): Promise<OperationResult<FileMemoryEntry>> {
    return getBridge().memoryUpdate(id, patch);
  },
  memoryRemove(id: string): Promise<OperationResult> {
    return getBridge().memoryRemove(id);
  },
  memoryClear(): Promise<OperationResult> {
    return getBridge().memoryClear();
  },
  memoryVerify(): Promise<OperationResult<FileMemoryEntry[]>> {
    return getBridge().memoryVerify();
  },
  // ---------- Phase 14: automation ----------
  automationList(): Promise<OperationResult<AutomationTask[]>> {
    return getBridge().automationList();
  },
  automationCreate(input: AutomationCreateInput): Promise<OperationResult<AutomationTask>> {
    return getBridge().automationCreate(input);
  },
  automationUpdate(id: string, patch: Partial<Pick<AutomationTask, 'enabled' | 'trigger' | 'action' | 'scopeDir' | 'policy' | 'name' | 'description'>>): Promise<OperationResult<AutomationTask>> {
    return getBridge().automationUpdate(id, patch);
  },
  automationDelete(id: string): Promise<OperationResult> {
    return getBridge().automationDelete(id);
  },
  automationRun(id: string): Promise<OperationResult<AutomationRunResult>> {
    return getBridge().automationRun(id);
  },
  automationTick(): Promise<OperationResult<AutomationRunResult[]>> {
    return getBridge().automationTick();
  },
  onAutomationEvent(cb: (result: AutomationRunResult) => void): () => void {
    return getBridge().onAutomationEvent(cb);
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
  copyText(text: string): Promise<OperationResult> {
    return getBridge().copyText(text);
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
  },
  // ---------- Phase 20: Copilot ----------
  copilotRefresh(): Promise<OperationResult<CopilotSnapshot>> {
    return getBridge().copilotRefresh();
  },
  copilotGetState(): Promise<OperationResult<CopilotSnapshot>> {
    return getBridge().copilotGetState();
  },
  copilotReview(insightId: string): Promise<OperationResult<CopilotActionPlan | null>> {
    return getBridge().copilotReview(insightId);
  },
  copilotRespond(payload: { text: string; context: CopilotContext }): Promise<OperationResult<CopilotResponse>> {
    return getBridge().copilotRespond(payload);
  },
  copilotDismiss(insightId: string): Promise<OperationResult<CopilotSnapshot>> {
    return getBridge().copilotDismiss(insightId);
  },
  copilotIgnoreKind(kind: CopilotInsightKind): Promise<OperationResult<CopilotSnapshot>> {
    return getBridge().copilotIgnoreKind(kind);
  },
  copilotRestoreKind(kind: CopilotInsightKind): Promise<OperationResult<CopilotSnapshot>> {
    return getBridge().copilotRestoreKind(kind);
  },
  copilotCreateAutomation(draft: CopilotAutomationDraftInput): Promise<OperationResult<AutomationTask>> {
    return getBridge().copilotCreateAutomation(draft);
  },
  // ---------- AI Provider configuration ----------
  aiProviderStatus(): Promise<OperationResult<AIProviderStatus>> {
    return getBridge().aiProviderStatus();
  },
  aiProviderListModels(providerId: string, baseUrl: string | null): Promise<OperationResult<AIModelInfo[]>> {
    return getBridge().aiProviderListModels(providerId, baseUrl);
  },
  aiProviderTestConnection(providerId: string, baseUrl: string | null, apiKey: string): Promise<OperationResult<AIConnectionTestResult>> {
    return getBridge().aiProviderTestConnection(providerId, baseUrl, apiKey);
  },
  aiProviderSave(input: AIProviderSaveInput): Promise<OperationResult<AIProviderConfig>> {
    return getBridge().aiProviderSave(input);
  },
  aiProviderSetActive(providerId: string | null): Promise<OperationResult<AIProviderStatus>> {
    return getBridge().aiProviderSetActive(providerId);
  },
  aiProviderSetDefaults(defaults: AIProviderDefaults): Promise<OperationResult<AIProviderStatus>> {
    return getBridge().aiProviderSetDefaults(defaults);
  },
  aiProviderClearKey(providerId: string): Promise<OperationResult<AIProviderStatus>> {
    return getBridge().aiProviderClearKey(providerId);
  },
  // ---------- Secure Vault ----------
  vaultStatus(): Promise<OperationResult<VaultStatus>> {
    return getBridge().vaultStatus();
  },
  vaultList(): Promise<OperationResult<VaultItem[]>> {
    return getBridge().vaultList();
  },
  vaultLock(request: VaultLockRequest): Promise<OperationResult<VaultBatchResult>> {
    return getBridge().vaultLock(request);
  },
  vaultUnlock(request: VaultUnlockRequest): Promise<OperationResult<VaultBatchResult>> {
    return getBridge().vaultUnlock(request);
  },
  vaultAuthenticate(password: string): Promise<OperationResult<{ authenticated: boolean }>> {
    return getBridge().vaultAuthenticate(password);
  },
  vaultSettings(): Promise<OperationResult<VaultSettings>> {
    return getBridge().vaultSettings();
  },
  vaultSaveSettings(settings: VaultSettings): Promise<OperationResult<VaultSettings>> {
    return getBridge().vaultSaveSettings(settings);
  },
  vaultChangePassword(request: VaultChangePasswordRequest): Promise<OperationResult<VaultStatus>> {
    return getBridge().vaultChangePassword(request);
  },
  vaultResetEmpty(): Promise<OperationResult<VaultStatus>> {
    return getBridge().vaultResetEmpty();
  }
};
