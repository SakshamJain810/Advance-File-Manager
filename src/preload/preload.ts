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
  duplicateEntries: (paths) => ipcRenderer.invoke(IPC.duplicateEntries, paths)
};

contextBridge.exposeInMainWorld('afmX', bridge);
