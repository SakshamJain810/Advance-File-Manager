import { app, BrowserWindow, ipcMain } from 'electron';
import { promises as fsp } from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import { IPC } from '../shared/ipc';
import {
  listDirectory,
  renameEntry,
  copyEntries,
  moveEntries,
  deleteEntries,
  duplicateEntries
} from './fileOps';
import { ok } from './fileOps';
import { readPreview } from './preview';
import { search } from './search';
import { analyzeDirectory, findCleanupCandidates } from './analytics';
import {
  loadFavorites,
  saveFavorites,
  loadSettings,
  saveSettings
} from './persistence';
import { setWatcherSender, watchDirectory, unwatchDirectory, stopAllWatchers } from './watcher';
import type { AppSettings, SearchOptions } from '../shared/types';

function listDrives(): Promise<import('../shared/types').OperationResult<string[]>> {
  const letters: string[] = [];
  for (let c = 65; c <= 90; c += 1) {
    letters.push(`${String.fromCharCode(c)}:\\`);
  }
  return Promise.all(
    letters.map(async (d) => {
      try {
        await fsp.access(d);
        return d;
      } catch {
        return null;
      }
    })
  ).then((arr) => ok(arr.filter((d): d is string => d !== null)));
}

function registerIpc(): void {
  ipcMain.handle(IPC.listDirectory, (_e, dir: string) => listDirectory(dir));
  ipcMain.handle(IPC.getHomeDirectory, () => ok(os.homedir()));
  ipcMain.handle(IPC.renameEntry, (_e, p: string, newName: string) => renameEntry(p, newName));
  ipcMain.handle(IPC.copyEntries, (_e, sources: string[], destDir: string) => copyEntries(sources, destDir));
  ipcMain.handle(IPC.moveEntries, (_e, sources: string[], destDir: string) => moveEntries(sources, destDir));
  ipcMain.handle(IPC.deleteEntries, (_e, paths: string[]) => deleteEntries(paths));
  ipcMain.handle(IPC.duplicateEntries, (_e, paths: string[]) => duplicateEntries(paths));
  ipcMain.handle(IPC.listDrives, () => listDrives());
  ipcMain.handle(IPC.readPreview, (_e, p: string) => readPreview(p));
  ipcMain.handle(IPC.search, (_e, options: SearchOptions) => search(options));
  ipcMain.handle(IPC.analyzeDirectory, (_e, dir: string) => analyzeDirectory(dir));
  ipcMain.handle(IPC.findCleanupCandidates, (_e, dir: string) => findCleanupCandidates(dir));
  ipcMain.handle(IPC.loadFavorites, () => loadFavorites());
  ipcMain.handle(IPC.saveFavorites, (_e, favorites: string[]) => saveFavorites(favorites));
  ipcMain.handle(IPC.loadSettings, () => loadSettings());
  ipcMain.handle(IPC.saveSettings, (_e, settings: AppSettings) => saveSettings(settings));
  ipcMain.handle(IPC.watchDirectory, (_e, dir: string) => {
    watchDirectory(dir);
    return ok();
  });
  ipcMain.handle(IPC.unwatchDirectory, (_e, dir: string) => {
    unwatchDirectory(dir);
    return ok();
  });
  ipcMain.on(IPC.startFileDrag, (e, paths: string[]) => {
    if (!Array.isArray(paths) || paths.length === 0) return;
    const first = paths[0];
    if (typeof first !== 'string') return;
    e.sender.startDrag({ file: first, icon: '' });
  });
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  setWatcherSender(win.webContents);

  const devServer = process.env.VITE_DEV_SERVER_URL;
  if (devServer) {
    void win.loadURL(devServer);
  } else {
    void win.loadFile(path.join(__dirname, '..', '..', 'renderer', 'index.html'));
  }
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopAllWatchers();
  setWatcherSender(null);
  if (process.platform !== 'darwin') app.quit();
});

app.on('quit', () => {
  stopAllWatchers();
});
