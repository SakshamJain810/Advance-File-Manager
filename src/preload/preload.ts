import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';
import type { AutomationRunResult, ConflictStrategy, FilesystemBridge } from '../shared/types';
import type { SystemMetrics } from '../shared/systemMetrics';

const bridge: FilesystemBridge = {
  listDirectory: (dir) => ipcRenderer.invoke(IPC.listDirectory, dir),
  getHomeDirectory: () => ipcRenderer.invoke(IPC.getHomeDirectory),
  renameEntry: (p, newName) => ipcRenderer.invoke(IPC.renameEntry, p, newName),
  copyEntries: (sources, destDir) => ipcRenderer.invoke(IPC.copyEntries, sources, destDir),
  moveEntries: (sources, destDir) => ipcRenderer.invoke(IPC.moveEntries, sources, destDir),
  deleteEntries: (paths) => ipcRenderer.invoke(IPC.deleteEntries, paths),
  duplicateEntries: (paths) => ipcRenderer.invoke(IPC.duplicateEntries, paths),
  listDrives: () => ipcRenderer.invoke(IPC.listDrives),
  getDrives: () => ipcRenderer.invoke(IPC.getDrives),
  openWith: (p) => ipcRenderer.invoke(IPC.openWith, p),
  trashEntries: (paths) => ipcRenderer.invoke(IPC.trashEntries, paths),
  checkPasteConflicts: (sources, destDir) => ipcRenderer.invoke(IPC.checkPasteConflicts, sources, destDir),
  copyEntriesWithStrategy: (sources, destDir, strategy: ConflictStrategy) =>
    ipcRenderer.invoke(IPC.copyEntries, sources, destDir, strategy),
  moveEntriesWithStrategy: (sources, destDir, strategy: ConflictStrategy) =>
    ipcRenderer.invoke(IPC.moveEntries, sources, destDir, strategy),
  getFileProperties: (p) => ipcRenderer.invoke(IPC.getFileProperties, p),
  hashFile: (p) => ipcRenderer.invoke(IPC.hashFile, p),
  createShortcut: (targetPath, destDir, name) => ipcRenderer.invoke(IPC.createShortcut, targetPath, destDir, name),
  createFolder: (parent, name) => ipcRenderer.invoke(IPC.createFolder, parent, name),
  createFile: (parent, name) => ipcRenderer.invoke(IPC.createFile, parent, name),
  copyRelativePaths: (rootDir, paths) => ipcRenderer.invoke(IPC.copyRelativePaths, rootDir, paths),
  compressZip: (sources, destZip) => ipcRenderer.invoke(IPC.compressZip, sources, destZip),
  extractZip: (zipPath, destDir) => ipcRenderer.invoke(IPC.extractZip, zipPath, destDir),
  listRecycleBin: () => ipcRenderer.invoke(IPC.listRecycleBin),
  restoreRecycleBin: (name, originalPath) => ipcRenderer.invoke(IPC.restoreRecycleBin, name, originalPath),
  emptyRecycleBin: () => ipcRenderer.invoke(IPC.emptyRecycleBin),
  startFileDrag: (paths) => {
    ipcRenderer.send(IPC.startFileDrag, paths);
  },
  openPath: (path) => ipcRenderer.invoke(IPC.openPath, path),
  agentRequest: (request) => ipcRenderer.invoke(IPC.agentRequest, request),
  agentConfirm: (confirmationId, approved) =>
    ipcRenderer.invoke(IPC.agentConfirm, { confirmationId, approved }),
  agentCancel: () => ipcRenderer.invoke(IPC.agentCancel),
  agentGetState: () => ipcRenderer.invoke(IPC.agentGetState),
  onAgentEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, event: Parameters<typeof cb>[0]) => cb(event);
    ipcRenderer.on(IPC.agentEvent, listener);
    return () => {
      ipcRenderer.removeListener(IPC.agentEvent, listener);
    };
  },
  onAgentState: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: Parameters<typeof cb>[0]) => cb(state);
    ipcRenderer.on(IPC.agentState, listener);
    return () => {
      ipcRenderer.removeListener(IPC.agentState, listener);
    };
  },
  agentVisionStatus: () => ipcRenderer.invoke(IPC.agentVisionStatus),
  agentVisionAnalyze: (input) => ipcRenderer.invoke(IPC.agentVisionAnalyze, input),
  agentStorageVisualization: () => ipcRenderer.invoke(IPC.agentStorageVisualization),
  agentFolderVisualization: (dir) => ipcRenderer.invoke(IPC.agentFolderVisualization, dir),
  findDuplicateCandidates: (dir) => ipcRenderer.invoke(IPC.agentDuplicateScan, dir),
  agentStorageTrend: () => ipcRenderer.invoke(IPC.agentStorageTrend),
  agentRecordStorageSample: () => ipcRenderer.invoke(IPC.agentRecordStorageSample),
  getSystemMetrics: () => ipcRenderer.invoke(IPC.systemMetrics),
  onSystemMetrics: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, metrics: SystemMetrics) => cb(metrics);
    ipcRenderer.on(IPC.systemMetricsEvent, listener);
    return () => {
      ipcRenderer.removeListener(IPC.systemMetricsEvent, listener);
    };
  },
  readPreview: (p) => ipcRenderer.invoke(IPC.readPreview, p),
  getThumbnail: (p) => ipcRenderer.invoke(IPC.thumbnail, p),
  shareDiscover: (forceRefresh) => ipcRenderer.invoke(IPC.shareDiscover, forceRefresh),
  shareExecute: (destinationId, paths) => ipcRenderer.invoke(IPC.shareExecute, destinationId, paths),
  discoverNetwork: () => ipcRenderer.invoke(IPC.discoverNetwork),
  getOneDriveLocations: () => ipcRenderer.invoke(IPC.oneDriveLocations),
  search: (options) => ipcRenderer.invoke(IPC.search, options),
  searchCancel: () => ipcRenderer.invoke(IPC.searchCancel),
  contentSearch: (query) => ipcRenderer.invoke(IPC.contentSearch, query),
  contentIndexStatus: () => ipcRenderer.invoke(IPC.contentIndexStatus),
  contentIndexRebuild: (dir) => ipcRenderer.invoke(IPC.contentIndexRebuild, dir),
  contentIndexClear: () => ipcRenderer.invoke(IPC.contentIndexClear),
  providerList: () => ipcRenderer.invoke(IPC.providerList),
  memoryList: () => ipcRenderer.invoke(IPC.memoryList),
  memoryAdd: (input) => ipcRenderer.invoke(IPC.memoryAdd, input),
  memoryUpdate: (id, patch) => ipcRenderer.invoke(IPC.memoryUpdate, id, patch),
  memoryRemove: (id) => ipcRenderer.invoke(IPC.memoryRemove, id),
  memoryClear: () => ipcRenderer.invoke(IPC.memoryClear),
  memoryVerify: () => ipcRenderer.invoke(IPC.memoryVerify),
  automationList: () => ipcRenderer.invoke(IPC.automationList),
  automationCreate: (input) => ipcRenderer.invoke(IPC.automationCreate, input),
  automationUpdate: (id, patch) => ipcRenderer.invoke(IPC.automationUpdate, id, patch),
  automationDelete: (id) => ipcRenderer.invoke(IPC.automationDelete, id),
  automationRun: (id) => ipcRenderer.invoke(IPC.automationRun, id),
  automationTick: () => ipcRenderer.invoke(IPC.automationTick),
  onAutomationEvent: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, result: AutomationRunResult) => cb(result);
    ipcRenderer.on(IPC.automationEvent, listener);
    return () => {
      ipcRenderer.removeListener(IPC.automationEvent, listener);
    };
  },
  analyzeDirectory: (dir) => ipcRenderer.invoke(IPC.analyzeDirectory, dir),
  findCleanupCandidates: (dir) => ipcRenderer.invoke(IPC.findCleanupCandidates, dir),
  loadFavorites: () => ipcRenderer.invoke(IPC.loadFavorites),
  saveFavorites: (favorites) => ipcRenderer.invoke(IPC.saveFavorites, favorites),
  copyText: (text) => ipcRenderer.invoke(IPC.copyText, text),
  loadSettings: () => ipcRenderer.invoke(IPC.loadSettings),
  saveSettings: (settings) => ipcRenderer.invoke(IPC.saveSettings, settings),
  watchDirectory: (dir) => ipcRenderer.invoke(IPC.watchDirectory, dir),
  unwatchDirectory: (dir) => ipcRenderer.invoke(IPC.unwatchDirectory, dir),
  onDirectoryChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, payload: { path: string }) => cb(payload);
    ipcRenderer.on(IPC.directoryChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.directoryChanged, listener);
    };
  },
  copilotRefresh: () => ipcRenderer.invoke(IPC.copilotRefresh),
  copilotGetState: () => ipcRenderer.invoke(IPC.copilotGetState),
  copilotReview: (insightId) => ipcRenderer.invoke(IPC.copilotReview, insightId),
  copilotRespond: (payload) => ipcRenderer.invoke(IPC.copilotRespond, payload),
  copilotDismiss: (insightId) => ipcRenderer.invoke(IPC.copilotDismiss, insightId),
  copilotIgnoreKind: (kind) => ipcRenderer.invoke(IPC.copilotIgnoreKind, kind),
  copilotRestoreKind: (kind) => ipcRenderer.invoke(IPC.copilotRestoreKind, kind),
  copilotCreateAutomation: (draft) => ipcRenderer.invoke(IPC.copilotCreateAutomation, draft),
  aiProviderStatus: () => ipcRenderer.invoke(IPC.aiProviderStatus),
  aiProviderListModels: (providerId, baseUrl) => ipcRenderer.invoke(IPC.aiProviderListModels, providerId, baseUrl),
  aiProviderTestConnection: (providerId, baseUrl, apiKey) => ipcRenderer.invoke(IPC.aiProviderTestConnection, providerId, baseUrl, apiKey),
  aiProviderSave: (input) => ipcRenderer.invoke(IPC.aiProviderSave, input),
  aiProviderSetActive: (providerId) => ipcRenderer.invoke(IPC.aiProviderSetActive, providerId),
  aiProviderSetDefaults: (defaults) => ipcRenderer.invoke(IPC.aiProviderSetDefaults, defaults),
  aiProviderClearKey: (providerId) => ipcRenderer.invoke(IPC.aiProviderClearKey, providerId),
  vaultStatus: () => ipcRenderer.invoke(IPC.vaultStatus),
  vaultList: () => ipcRenderer.invoke(IPC.vaultList),
  vaultLock: (request) => ipcRenderer.invoke(IPC.vaultLock, request),
  vaultUnlock: (request) => ipcRenderer.invoke(IPC.vaultUnlock, request),
  vaultAuthenticate: (password) => ipcRenderer.invoke(IPC.vaultAuthenticate, password),
  vaultSettings: () => ipcRenderer.invoke(IPC.vaultSettings),
  vaultSaveSettings: (settings) => ipcRenderer.invoke(IPC.vaultSaveSettings, settings),
  vaultChangePassword: (request) => ipcRenderer.invoke(IPC.vaultChangePassword, request),
  vaultResetEmpty: () => ipcRenderer.invoke(IPC.vaultResetEmpty)
};

contextBridge.exposeInMainWorld('afmX', bridge);
