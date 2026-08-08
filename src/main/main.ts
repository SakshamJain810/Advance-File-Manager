import { app, BrowserWindow, ipcMain } from 'electron';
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

function registerIpc(): void {
  ipcMain.handle(IPC.listDirectory, (_e, dir: string) => listDirectory(dir));
  ipcMain.handle(IPC.getHomeDirectory, () => ok(os.homedir()));
  ipcMain.handle(IPC.renameEntry, (_e, p: string, newName: string) => renameEntry(p, newName));
  ipcMain.handle(IPC.copyEntries, (_e, sources: string[], destDir: string) => copyEntries(sources, destDir));
  ipcMain.handle(IPC.moveEntries, (_e, sources: string[], destDir: string) => moveEntries(sources, destDir));
  ipcMain.handle(IPC.deleteEntries, (_e, paths: string[]) => deleteEntries(paths));
  ipcMain.handle(IPC.duplicateEntries, (_e, paths: string[]) => duplicateEntries(paths));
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
  if (process.platform !== 'darwin') app.quit();
});
