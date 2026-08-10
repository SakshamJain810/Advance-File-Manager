import { app, BrowserWindow, ipcMain, Menu, nativeImage, shell } from 'electron';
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
import {
  invalidRequest,
  isAgentConfirmationPayload,
  isAgentRequest,
  isAppSettings,
  isNonEmptyString,
  isPathList,
  isSearchOptions,
  isVisionInput
} from './ipcValidation';
import { getDrives } from './drives';
import { AgentOrchestrator } from './agent/orchestrator';
import { createDefaultRegistry } from './agent/toolRegistry';
import { LocalHeuristicProvider } from './agent/llmProvider';
import { visionRegistry, analyzeVision } from './agent/vision';
import { buildStorageVisualization, buildFolderVisualization } from './agent/visualization';
import { duplicateCandidates } from './agent/intelligence';
import type { OperationResult } from '../shared/types';

// 32x32 blue PNG used as the native OS drag icon (data URL avoids a file dependency).
const DRAG_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAALklEQVR4nO3OIQEAAAgDsEcjGs1PDMzE/DLbfoqAgICAgICAgICAgICAgMB34ABGofiXc8iddAAAAABJRU5ErkJggg==';

// IPC input sanity checks live in ./ipcValidation (pure module, unit-tested).
function listDrives(): Promise<OperationResult<string[]>> {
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

// ---------- Agent foundation (singleton) ----------
const registry = createDefaultRegistry();
const provider = new LocalHeuristicProvider(registry);

function broadcast(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(channel, payload);
  }
}

const orchestrator = new AgentOrchestrator({
  registry,
  provider,
  onEvent: (event) => broadcast(IPC.agentEvent, event),
  onState: (state) => broadcast(IPC.agentState, state)
});

function registerIpc(): void {
  ipcMain.handle(IPC.listDirectory, (_e, dir: unknown) =>
    isNonEmptyString(dir) ? listDirectory(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.getHomeDirectory, () => ok(os.homedir()));
  ipcMain.handle(IPC.renameEntry, (_e, p: unknown, newName: unknown) =>
    isNonEmptyString(p) && isNonEmptyString(newName) ? renameEntry(p, newName) : invalidRequest()
  );
  ipcMain.handle(IPC.copyEntries, (_e, sources: unknown, destDir: unknown) =>
    isPathList(sources) && isNonEmptyString(destDir) ? copyEntries(sources, destDir) : invalidRequest()
  );
  ipcMain.handle(IPC.moveEntries, (_e, sources: unknown, destDir: unknown) =>
    isPathList(sources) && isNonEmptyString(destDir) ? moveEntries(sources, destDir) : invalidRequest()
  );
  ipcMain.handle(IPC.deleteEntries, (_e, paths: unknown) =>
    isPathList(paths) ? deleteEntries(paths) : invalidRequest()
  );
  ipcMain.handle(IPC.duplicateEntries, (_e, paths: unknown) =>
    isPathList(paths) ? duplicateEntries(paths) : invalidRequest()
  );
  ipcMain.handle(IPC.openPath, async (_e, p: unknown) => {
    if (!isNonEmptyString(p)) return invalidRequest();
    try {
      const err = await shell.openPath(p);
      return err ? { ok: false, error: err } : ok();
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Could not open path.' };
    }
  });
  ipcMain.handle(IPC.listDrives, () => listDrives());
  ipcMain.handle(IPC.getDrives, async () => ok(await getDrives()));
  ipcMain.handle(IPC.agentRequest, (_e, request: unknown) =>
    isAgentRequest(request) ? orchestrator.submit(request).then(ok) : invalidRequest()
  );
  ipcMain.handle(IPC.agentConfirm, (_e, payload: unknown) =>
    isAgentConfirmationPayload(payload)
      ? orchestrator.confirm(payload.confirmationId, payload.approved)
      : invalidRequest()
  );
  ipcMain.handle(IPC.agentCancel, () => {
    orchestrator.cancel();
    return ok();
  });
  ipcMain.handle(IPC.agentGetState, () => ok(orchestrator.getState()));
  ipcMain.handle(IPC.agentVisionStatus, () => ok(visionRegistry.status()));
  ipcMain.handle(IPC.agentVisionAnalyze, async (_e, input: unknown) =>
    isVisionInput(input) ? ok(await analyzeVision(input)) : invalidRequest()
  );
  ipcMain.handle(IPC.agentStorageVisualization, async () => ok(await buildStorageVisualization()));
  ipcMain.handle(IPC.agentFolderVisualization, async (_e, dir: unknown) =>
    isNonEmptyString(dir) ? ok(await buildFolderVisualization(dir)) : invalidRequest()
  );
  ipcMain.handle(IPC.agentDuplicateScan, async (_e, dir: unknown) =>
    isNonEmptyString(dir) ? ok(await duplicateCandidates(dir)) : invalidRequest()
  );
  ipcMain.handle(IPC.readPreview, (_e, p: unknown) =>
    isNonEmptyString(p) ? readPreview(p) : invalidRequest()
  );
  ipcMain.handle(IPC.search, (_e, options: unknown) =>
    isSearchOptions(options) ? search(options) : invalidRequest()
  );
  ipcMain.handle(IPC.analyzeDirectory, (_e, dir: unknown) =>
    isNonEmptyString(dir) ? analyzeDirectory(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.findCleanupCandidates, (_e, dir: unknown) =>
    isNonEmptyString(dir) ? findCleanupCandidates(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.loadFavorites, () => loadFavorites());
  ipcMain.handle(IPC.saveFavorites, (_e, favorites: unknown) =>
    isPathList(favorites) ? saveFavorites(favorites) : invalidRequest()
  );
  ipcMain.handle(IPC.loadSettings, () => loadSettings());
  ipcMain.handle(IPC.saveSettings, (_e, settings: unknown) =>
    isAppSettings(settings) ? saveSettings(settings) : invalidRequest()
  );
  ipcMain.handle(IPC.watchDirectory, (_e, dir: unknown) => {
    if (!isNonEmptyString(dir)) return invalidRequest();
    watchDirectory(dir);
    return ok();
  });
  ipcMain.handle(IPC.unwatchDirectory, (_e, dir: unknown) => {
    if (!isNonEmptyString(dir)) return invalidRequest();
    unwatchDirectory(dir);
    return ok();
  });
  ipcMain.on(IPC.startFileDrag, (e, paths: unknown) => {
    if (!isPathList(paths) || paths.length === 0) return;
    try {
      const icon = nativeImage.createFromDataURL(DRAG_ICON_DATA_URL);
      // `files` carries the full selection; `file` is required by the API and
      // is overridden by `files` when multiple paths are present.
      e.sender.startDrag({ file: paths[0], files: paths, icon });
    } catch (err) {
      // The window may have been destroyed between send and handling; there is
      // nothing left to drag — log and move on rather than crashing the app.
      console.warn('[afm] startDrag failed:', err);
    }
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
      // Sandboxed renderer: the preload is bundled (scripts/build-preload.cjs)
      // into a single file that only requires `electron`, which is supported
      // in sandboxed preloads. This is safe and keeps a compromised renderer
      // from reaching Node.js.
      sandbox: true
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
  // AFM-X uses its own custom top toolbar — remove the native application
  // menu (File/Edit/View/Window/Help). Native window controls remain.
  Menu.setApplicationMenu(null);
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
