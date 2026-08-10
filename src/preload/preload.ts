import { contextBridge, ipcRenderer } from 'electron';
import { IPC } from '../shared/ipc';
import type { FilesystemBridge } from '../shared/types';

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
  readPreview: (p) => ipcRenderer.invoke(IPC.readPreview, p),
  search: (options) => ipcRenderer.invoke(IPC.search, options),
  analyzeDirectory: (dir) => ipcRenderer.invoke(IPC.analyzeDirectory, dir),
  findCleanupCandidates: (dir) => ipcRenderer.invoke(IPC.findCleanupCandidates, dir),
  loadFavorites: () => ipcRenderer.invoke(IPC.loadFavorites),
  saveFavorites: (favorites) => ipcRenderer.invoke(IPC.saveFavorites, favorites),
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
  }
};

contextBridge.exposeInMainWorld('afmX', bridge);
