import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeImage, shell } from 'electron';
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
  duplicateEntries,
  ok
} from './fileOps';
import { readPreview } from './preview';
import { thumbnailDataUrl } from './thumbnails';
import { search } from './search';
import { analyzeDirectory, findCleanupCandidates } from './analytics';
import {
  loadFavorites,
  saveFavorites,
  loadSettings,
  saveSettings,
  recordStorageSample,
  storageTrend
} from './persistence';
import { setWatcherSender, watchDirectory, unwatchDirectory, stopAllWatchers } from './watcher';import {
  invalidRequest,
  isAbsoluteWindowsPath,
  isAgentConfirmationPayload,
  isAgentRequest,
  isAIDefaults,
  isAIProviderId,
  isAISaveInput,
  isAppSettings,
  isConflictStrategy,
  isNonEmptyOrNullString,
  isNonEmptyString,
  isPathList,
  isSearchOptions,
  isVisionInput,
  isVaultLockRequest,
  isVaultChangePasswordRequest,
  isVaultSettingsInput,
  isVaultUnlockRequest
} from './ipcValidation';
import type { ConflictStrategy } from '../shared/types';
import { getDrives } from './drives';
import { hiddenNamesIn } from './winIntegration';
import { checkPasteConflicts, trashEntries, createFolder, createFile } from './fileOps';
import { relativePathsFrom } from './relativePath';
import { getFileProperties, hashFileSha256 } from './fileInfo';
import {
  openWithDialog,
  createShortcut as createWindowsShortcut,
  discoverNetworkLocations
} from './winIntegration';
import { discoverDestinations as discoverShareDestinations, executeDestination as executeShareDestination } from './shareSendTo';
import { discoverOneDriveRoots } from './oneDrive';
import { createZip, extractZip } from './zip';
import { listRecycleBin, restoreRecycleBinItem, emptyRecycleBin } from './recycleBin';
import { SystemMetricsMonitor } from './systemMetrics';
import { AgentOrchestrator } from './agent/orchestrator';
import { createDefaultRegistry } from './agent/toolRegistry';
import { LocalHeuristicProvider } from './agent/llmProvider';
import { visionRegistry, analyzeVision } from './agent/vision';
import { buildStorageVisualization, buildFolderVisualization } from './agent/visualization';
import { duplicateCandidates } from './agent/intelligence';
import { searchContent, rebuildIndex, clearIndex, indexStats } from './contentIndex';
import { providerRegistry } from './providers/registry';
import { getVaultStore } from './vault/vaultStore';
import { getAIProviderStore } from './providers/aiProviderStore';
import { refreshAIRuntime, logAIProviderStartup } from './providers/aiRuntime';
import { listMemory, addMemory, updateMemory, removeMemory, clearMemory, verifyMemoryPaths, resolveMemoryPath } from './fileMemory';
import {
  refreshCopilot,
  getCopilotSnapshot,
  reviewInsight,
  copilotRespond,
  dismissInsight,
  ignoreKind,
  restoreKind,
  loadCopilotPreferences
} from './copilot';
import {
  listAutomations,
  createAutomation,
  updateAutomation,
  deleteAutomation,
  runAutomationNow,
  tickAutomations,
  startAutomationScheduler,
  stopAutomationScheduler,
  isValidTrigger,
  isValidAction
} from './automation';
import type { OperationResult } from '../shared/types';
import { isCopilotInsightKind } from '../shared/copilotTypes';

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
const localProvider = new LocalHeuristicProvider(registry, {
  resolve: async (q) => {
    const res = await resolveMemoryPath(q);
    return res.ok && res.data ? res.data : null;
  }
});

// The orchestrator reads `options.provider` per request, so a mutable holder
// lets the configured AI provider become the agent's provider at runtime
// without rebuilding the orchestrator. Defaults to the local planner;
// refreshAIRuntime() swaps in a RemoteLLMProvider when a provider is active.
let activeAgentProvider = localProvider;
const provider = {
  id: 'dynamic',
  name: 'Agent provider',
  description: 'The active agent provider (local planner or configured AI provider).',
  kind: 'local' as const,
  configured: true,
  generate: (prompt: string, opts?: Parameters<typeof localProvider.generate>[1]) => activeAgentProvider.generate(prompt, opts),
  plan: (request: Parameters<typeof localProvider.plan>[0], context: Parameters<typeof localProvider.plan>[1]) => activeAgentProvider.plan(request, context),
  buildFollowUp: (step: Parameters<typeof localProvider.buildFollowUp>[0], result: Parameters<typeof localProvider.buildFollowUp>[1]) =>
    activeAgentProvider.buildFollowUp(step, result)
};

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

// Centralized real system metrics (CPU/RAM/GPU/NET) — one poller in main,
// pushed to every window. Never fabricated; unavailable metrics are null.
const metricsMonitor = new SystemMetricsMonitor((metrics) => broadcast(IPC.systemMetricsEvent, metrics));

function registerIpc(): void {
  ipcMain.handle(IPC.listDirectory, async (_e, dir: unknown) => {
    if (!isNonEmptyString(dir)) return invalidRequest();
    // Honour the "show hidden files" setting using REAL Windows hidden
    // attributes. If the attribute lookup fails, list everything rather than
    // wrongly hiding files.
    const res = await listDirectory(dir);
    if (!res.ok || !res.data) return res;
    const settings = await loadSettings();
    const showHidden = settings.ok && settings.data ? settings.data.showHiddenFiles : false;
    if (showHidden) return res;
    const hidden = await hiddenNamesIn(dir);
    if (!hidden || hidden.length === 0) return res;
    res.data = res.data.filter((e) => !hidden.includes(e.name));
    // Inject synthetic LOCKED placeholders for vault items whose original
    // location is directly inside this folder. The real item is encrypted in
    // the vault and not on disk; the placeholder shows safe metadata only.
    const vault = getVaultStore();
    if (vault) {
      const locked = await vault.lockedChildrenOf(dir);
      if (locked.length > 0) {
        const existing = new Set(res.data.map((e) => e.name.toLowerCase()));
        for (const item of locked) {
          if (existing.has(item.name.toLowerCase())) continue;
          res.data.push({
            name: item.name,
            path: item.originalPath,
            kind: item.kind,
            size: 0,
            modified: item.lockedAt,
            locked: true,
            note: 'Locked — unlock from the Secure Vault to access'
          });
        }
        res.data.sort((a, b) =>
          a.kind !== b.kind ? (a.kind === 'directory' ? -1 : 1) : a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
        );
      }
    }
    return res;
  });
  ipcMain.handle(IPC.getHomeDirectory, () => ok(os.homedir()));
  ipcMain.handle(IPC.renameEntry, (_e, p: unknown, newName: unknown) =>
    isNonEmptyString(p) && isNonEmptyString(newName) ? renameEntry(p, newName) : invalidRequest()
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
  // ---------- Phase 4: Explorer parity operations ----------
  ipcMain.handle(IPC.openWith, async (_e, p: unknown) =>
    isNonEmptyString(p) ? openWithDialog(p) : invalidRequest()
  );
  ipcMain.handle(IPC.trashEntries, async (_e, paths: unknown) =>
    isPathList(paths) ? trashEntries(paths) : invalidRequest()
  );
  ipcMain.handle(IPC.checkPasteConflicts, async (_e, sources: unknown, destDir: unknown) =>
    isPathList(sources) && isNonEmptyString(destDir) ? checkPasteConflicts(sources, destDir) : invalidRequest()
  );
  ipcMain.handle(IPC.copyEntries, (_e, sources: unknown, destDir: unknown, strategy: unknown) => {
    const strat = (strategy ?? 'keep-both') as ConflictStrategy;
    return isPathList(sources) && isNonEmptyString(destDir) && isConflictStrategy(strat)
      ? copyEntries(sources, destDir, strat)
      : invalidRequest();
  });
  ipcMain.handle(IPC.moveEntries, (_e, sources: unknown, destDir: unknown, strategy: unknown) => {
    const strat = (strategy ?? 'cancel') as ConflictStrategy;
    return isPathList(sources) && isNonEmptyString(destDir) && isConflictStrategy(strat)
      ? moveEntries(sources, destDir, strat)
      : invalidRequest();
  });
  ipcMain.handle(IPC.getFileProperties, async (_e, p: unknown) =>
    isNonEmptyString(p) ? getFileProperties(p) : invalidRequest()
  );
  ipcMain.handle(IPC.hashFile, async (_e, p: unknown) =>
    isNonEmptyString(p) ? hashFileSha256(p) : invalidRequest()
  );
  ipcMain.handle(IPC.createShortcut, async (_e, targetPath: unknown, destDir: unknown, name: unknown) =>
    isNonEmptyString(targetPath) && isNonEmptyString(destDir) && isNonEmptyString(name)
      ? createWindowsShortcut(targetPath, destDir, name)
      : invalidRequest()
  );
  ipcMain.handle(IPC.createFolder, async (_e, parent: unknown, name: unknown) =>
    isNonEmptyString(parent) && isNonEmptyString(name) ? createFolder(parent, name) : invalidRequest()
  );
  ipcMain.handle(IPC.createFile, async (_e, parent: unknown, name: unknown) =>
    isNonEmptyString(parent) && isNonEmptyString(name) ? createFile(parent, name) : invalidRequest()
  );
  // Copy Relative Path: the renderer supplies the current root + selection; the
  // main process computes the real relative paths (never guessed) and writes
  // them to the clipboard. Validation keeps arbitrary paths out.
  ipcMain.handle(IPC.copyRelativePaths, (_e, rootDir: unknown, paths: unknown) => {
    if (!isNonEmptyString(rootDir) || !isPathList(paths) || paths.length === 0) return invalidRequest();
    const lines = relativePathsFrom(rootDir, paths);
    if (lines.length === 0) return invalidRequest();
    clipboard.writeText(lines.join('\n'));
    return ok(lines);
  });
  ipcMain.handle(IPC.compressZip, async (_e, sources: unknown, destZip: unknown) =>
    isPathList(sources) && isNonEmptyString(destZip) ? createZip(sources.map((p) => ({ path: p, arcName: p.split(/[\\/]+/).pop() ?? p })), destZip) : invalidRequest()
  );
  ipcMain.handle(IPC.extractZip, async (_e, zipPath: unknown, destDir: unknown) =>
    isNonEmptyString(zipPath) && isNonEmptyString(destDir) ? extractZip(zipPath, destDir) : invalidRequest()
  );
  ipcMain.handle(IPC.listRecycleBin, () => listRecycleBin());
  ipcMain.handle(IPC.restoreRecycleBin, async (_e, name: unknown, originalPath: unknown) =>
    isNonEmptyString(name) && (originalPath === undefined || originalPath === null || isNonEmptyString(originalPath))
      ? restoreRecycleBinItem(name, typeof originalPath === 'string' ? originalPath : undefined)
      : invalidRequest()
  );
  ipcMain.handle(IPC.emptyRecycleBin, () => emptyRecycleBin());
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
  ipcMain.handle(IPC.agentStorageTrend, () => storageTrend());
  ipcMain.handle(IPC.systemMetrics, () => ok(metricsMonitor.getLatest()));
  ipcMain.handle(IPC.agentRecordStorageSample, async () => {
    const drives = await getDrives();
    const sample = {
      timestamp: Date.now(),
      drives: drives
        .filter((d) => d.available && d.capacity !== undefined && d.used !== undefined)
        .map((d) => ({ letter: d.letter, capacity: d.capacity as number, used: d.used as number, free: d.free as number }))
    };
    return recordStorageSample(sample);
  });
  ipcMain.handle(IPC.agentFolderVisualization, async (_e, dir: unknown) =>
    isNonEmptyString(dir) ? ok(await buildFolderVisualization(dir)) : invalidRequest()
  );
  ipcMain.handle(IPC.agentDuplicateScan, async (_e, dir: unknown) =>
    isNonEmptyString(dir) ? ok(await duplicateCandidates(dir)) : invalidRequest()
  );
  ipcMain.handle(IPC.readPreview, (_e, p: unknown) =>
    isNonEmptyString(p) ? readPreview(p) : invalidRequest()
  );
  ipcMain.handle(IPC.thumbnail, async (_e, p: unknown) => {
    if (!isNonEmptyString(p)) return invalidRequest();
    // Honest thumbnails: null when the OS cannot produce one (non-image, too
    // large, missing) so the renderer falls back to the type icon.
    return ok(await thumbnailDataUrl(p));
  });
  // ---------- Phase 5.2: unified Share / Send To ----------
  ipcMain.handle(IPC.shareDiscover, (_e, forceRefresh: unknown) =>
    discoverShareDestinations(forceRefresh === true)
  );
  ipcMain.handle(IPC.shareExecute, async (_e, destinationId: unknown, paths: unknown) =>
    isNonEmptyString(destinationId) && isPathList(paths) && paths.every(isAbsoluteWindowsPath)
      ? executeShareDestination(destinationId, paths)
      : invalidRequest()
  );
  ipcMain.handle(IPC.discoverNetwork, async () => ok(await discoverNetworkLocations()));
  // Real OneDrive root discovery for navigation (empty when none configured —
  // never a hardcoded "C:\Users\<user>\OneDrive").
  ipcMain.handle(IPC.oneDriveLocations, async () => ok(await discoverOneDriveRoots()));
  // Plain-search cancellation: the engine's cooperative signal is shared with
  // the in-flight traversal; searchCancel aborts it so partial results return
  // with cancelled=true (never a silent full/empty claim).
  let activeSearchSignal: { aborted: boolean } | null = null;
  ipcMain.handle(IPC.search, (_e, options: unknown) => {
    if (!isSearchOptions(options)) return invalidRequest();
    const signal = { aborted: false };
    activeSearchSignal = signal;
    return search(options, { signal });
  });
  ipcMain.handle(IPC.searchCancel, () => {
    if (activeSearchSignal) activeSearchSignal.aborted = true;
    return ok(true);
  });
  // ---------- Phase 8: content/text search ----------
  ipcMain.handle(IPC.contentSearch, async (_e, query: unknown) =>
    isNonEmptyString(query) ? searchContent(query) : invalidRequest()
  );
  ipcMain.handle(IPC.contentIndexStatus, () => indexStats());
  ipcMain.handle(IPC.contentIndexRebuild, async (_e, dir: unknown) =>
    isNonEmptyString(dir) ? rebuildIndex(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.contentIndexClear, () => clearIndex());
  // ---------- Phase 18: provider registry ----------
  ipcMain.handle(IPC.providerList, () => ok(providerRegistry.list()));

  // ---------- AI Provider configuration ----------
  ipcMain.handle(IPC.aiProviderStatus, async () => {
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    return ok(await store.getStatus());
  });
  ipcMain.handle(IPC.aiProviderListModels, async (_e, providerId: unknown, baseUrl: unknown) => {
    if (!isAIProviderId(providerId) || !isNonEmptyOrNullString(baseUrl)) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    return store.listModelsFor(providerId, baseUrl);
  });
  ipcMain.handle(IPC.aiProviderTestConnection, async (_e, providerId: unknown, baseUrl: unknown, apiKey: unknown) => {
    if (!isAIProviderId(providerId) || !isNonEmptyOrNullString(baseUrl)) return invalidRequest();
    if (typeof apiKey !== 'string' || apiKey.length > 4096) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    return store.testConnectionFor(providerId, baseUrl, apiKey);
  });
  ipcMain.handle(IPC.aiProviderSave, async (_e, input: unknown) => {
    if (!isAISaveInput(input)) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    const res = await store.saveConfig(input);
    if (res.ok) await refreshAIRuntime(store, localProvider);
    return res;
  });
  ipcMain.handle(IPC.aiProviderSetActive, async (_e, providerId: unknown) => {
    if (providerId !== null && !isAIProviderId(providerId)) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    await store.setActive(providerId);
    await refreshAIRuntime(store, localProvider);
    return ok(await store.getStatus());
  });
  ipcMain.handle(IPC.aiProviderSetDefaults, async (_e, defaults: unknown) => {
    if (!isAIDefaults(defaults)) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    await store.setDefaults(defaults);
    await refreshAIRuntime(store, localProvider);
    return ok(await store.getStatus());
  });
  ipcMain.handle(IPC.aiProviderClearKey, async (_e, providerId: unknown) => {
    if (!isAIProviderId(providerId)) return invalidRequest();
    const store = getAIProviderStore();
    if (!store) return { ok: false, error: 'AI provider storage is unavailable.' };
    await store.clearKey(providerId);
    await refreshAIRuntime(store, localProvider);
    return ok(await store.getStatus());
  });

  // ---------- Secure Vault ----------
  type VaultAccess = { ok: true; data: import('./vault/vaultStore').VaultStore } | { ok: false; error: string };
  const vaultHandlers = (): VaultAccess => {
    const vault = getVaultStore();
    if (!vault) return { ok: false, error: 'Vault is unavailable on this system.' };
    return { ok: true, data: vault };
  };
  ipcMain.handle(IPC.vaultStatus, async () => {
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return ok(await vault.data.status());
  });
  ipcMain.handle(IPC.vaultList, async () => {
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.list();
  });
  ipcMain.handle(IPC.vaultLock, async (_e, request: unknown) => {
    if (!isVaultLockRequest(request)) return invalidRequest();
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.lock(request);
  });
  ipcMain.handle(IPC.vaultUnlock, async (_e, request: unknown) => {
    if (!isVaultUnlockRequest(request)) return invalidRequest();
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.unlock(request);
  });
  ipcMain.handle(IPC.vaultAuthenticate, async (_e, password: unknown) => {
    if (typeof password !== 'string' || password.length > 512) return invalidRequest();
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return ok(await vault.data.authenticate(password));
  });
  ipcMain.handle(IPC.vaultSettings, async () => {
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return ok(await vault.data.getSettings());
  });
  ipcMain.handle(IPC.vaultSaveSettings, async (_e, settings: unknown) => {
    if (!isVaultSettingsInput(settings)) return invalidRequest();
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.saveSettings(settings);
  });
  ipcMain.handle(IPC.vaultChangePassword, async (_e, request: unknown) => {
    if (!isVaultChangePasswordRequest(request)) return invalidRequest();
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.changePassword(request);
  });
  ipcMain.handle(IPC.vaultResetEmpty, async () => {
    const vault = vaultHandlers();
    if (!vault.ok) return vault;
    return vault.data.resetEmpty();
  });
  // ---------- Phase 19: personal file memory ----------
  ipcMain.handle(IPC.memoryList, () => listMemory());
  ipcMain.handle(IPC.memoryAdd, async (_e, input: unknown) => {
    const obj = input as { type?: unknown; label?: unknown; path?: unknown; note?: unknown } | null;
    if (!obj || typeof obj !== 'object' || typeof obj.type !== 'string' || typeof obj.label !== 'string') {
      return invalidRequest();
    }
    return addMemory({
      type: obj.type as never,
      label: obj.label,
      path: typeof obj.path === 'string' ? obj.path : null,
      note: typeof obj.note === 'string' ? obj.note : undefined
    });
  });
  ipcMain.handle(IPC.memoryUpdate, async (_e, id: unknown, patch: unknown) => {
    if (!isNonEmptyString(id) || typeof patch !== 'object' || patch === null) return invalidRequest();
    const p = patch as Record<string, unknown>;
    const clean: { label?: string; path?: string | null; note?: string; disabled?: boolean } = {};
    if (typeof p.label === 'string') clean.label = p.label;
    if ('path' in p) clean.path = typeof p.path === 'string' ? p.path : null;
    if (typeof p.note === 'string') clean.note = p.note;
    if (typeof p.disabled === 'boolean') clean.disabled = p.disabled;
    return updateMemory(id, clean);
  });
  ipcMain.handle(IPC.memoryRemove, async (_e, id: unknown) =>
    isNonEmptyString(id) ? removeMemory(id) : invalidRequest()
  );
  ipcMain.handle(IPC.memoryClear, () => clearMemory());
  ipcMain.handle(IPC.memoryVerify, () => verifyMemoryPaths());
  // ---------- Phase 20: Copilot ----------
  ipcMain.handle(IPC.copilotRefresh, () => refreshCopilot());
  ipcMain.handle(IPC.copilotGetState, () => ok(getCopilotSnapshot()));
  ipcMain.handle(IPC.copilotReview, async (_e, insightId: unknown) =>
    isNonEmptyString(insightId) ? ok(await reviewInsight(insightId)) : invalidRequest()
  );
  ipcMain.handle(IPC.copilotRespond, async (_e, payload: unknown) => {
    const obj = payload as { text?: unknown; context?: unknown } | null;
    if (!obj || typeof obj !== 'object' || typeof obj.text !== 'string' || !obj.text.trim()) return invalidRequest();
    const ctx = (obj.context ?? {}) as Record<string, unknown>;
    const context = {
      currentDir: typeof ctx.currentDir === 'string' ? ctx.currentDir : undefined,
      selectedFiles: Array.isArray(ctx.selectedFiles) && ctx.selectedFiles.every((p) => typeof p === 'string')
        ? (ctx.selectedFiles as string[])
        : undefined
    };
    return ok(await copilotRespond(obj.text, context));
  });
  ipcMain.handle(IPC.copilotDismiss, async (_e, insightId: unknown) =>
    isNonEmptyString(insightId) ? ok(dismissInsight(insightId)) : invalidRequest()
  );
  ipcMain.handle(IPC.copilotIgnoreKind, async (_e, kind: unknown) =>
    isCopilotInsightKind(kind) ? ok(await ignoreKind(kind)) : invalidRequest()
  );
  ipcMain.handle(IPC.copilotRestoreKind, async (_e, kind: unknown) =>
    isCopilotInsightKind(kind) ? ok(await restoreKind(kind)) : invalidRequest()
  );
  ipcMain.handle(IPC.copilotCreateAutomation, async (_e, draft: unknown) => {
    const d = draft as {
      name?: unknown; description?: unknown; scopeDir?: unknown;
      trigger?: { kind?: unknown; day?: unknown; at?: unknown };
      action?: unknown;
    } | null;
    if (!d || typeof d !== 'object' || typeof d.name !== 'string' || !d.name.trim() || typeof d.scopeDir !== 'string') {
      return invalidRequest();
    }
    const trigger = d.trigger;
    if (!trigger || trigger.kind !== 'weekly' || typeof trigger.day !== 'number' || typeof trigger.at !== 'string') {
      return invalidRequest();
    }
    const action = d.action === 'cleanup_report' ? 'cleanup_report' : 'analyze';
    return createAutomation({
      name: d.name.trim(),
      description: typeof d.description === 'string' ? d.description : undefined,
      trigger: { kind: 'weekly', day: trigger.day, at: trigger.at },
      action,
      scopeDir: d.scopeDir,
      policy: 'report_only'
    });
  });
  // ---------- Phase 14: automation ----------
  ipcMain.handle(IPC.automationList, () => listAutomations());
  ipcMain.handle(IPC.automationCreate, async (_e, input: unknown) => {
    const obj = input as {
      name?: unknown; description?: unknown; trigger?: unknown; action?: unknown; scopeDir?: unknown; policy?: unknown;
    } | null;
    if (!obj || typeof obj !== 'object' || typeof obj.name !== 'string' || typeof obj.scopeDir !== 'string') {
      return invalidRequest();
    }
    if (!isValidTrigger(obj.trigger) || !isValidAction(obj.action)) return invalidRequest();
    return createAutomation({
      name: obj.name,
      description: typeof obj.description === 'string' ? obj.description : undefined,
      trigger: obj.trigger as never,
      action: obj.action as never,
      scopeDir: obj.scopeDir,
      policy: obj.policy === 'propose_actions' ? 'propose_actions' : 'report_only'
    });
  });
  ipcMain.handle(IPC.automationUpdate, async (_e, id: unknown, patch: unknown) => {
    if (!isNonEmptyString(id) || typeof patch !== 'object' || patch === null) return invalidRequest();
    const p = patch as Record<string, unknown>;
    const clean: Record<string, unknown> = {};
    if (typeof p.enabled === 'boolean') clean.enabled = p.enabled;
    if (typeof p.name === 'string') clean.name = p.name;
    if (typeof p.description === 'string') clean.description = p.description;
    if (typeof p.scopeDir === 'string') clean.scopeDir = p.scopeDir;
    if (isValidTrigger(p.trigger)) clean.trigger = p.trigger;
    if (isValidAction(p.action)) clean.action = p.action;
    if (p.policy === 'report_only' || p.policy === 'propose_actions') clean.policy = p.policy;
    return updateAutomation(id, clean as never);
  });
  ipcMain.handle(IPC.automationDelete, async (_e, id: unknown) =>
    isNonEmptyString(id) ? deleteAutomation(id) : invalidRequest()
  );
  ipcMain.handle(IPC.automationRun, async (_e, id: unknown) =>
    isNonEmptyString(id) ? runAutomationNow(id) : invalidRequest()
  );
  ipcMain.handle(IPC.automationTick, async () => ok(await tickAutomations()));
  ipcMain.handle(IPC.analyzeDirectory, (_e, dir: unknown) =>
    isNonEmptyString(dir) ? analyzeDirectory(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.findCleanupCandidates, (_e, dir: unknown) =>
    isNonEmptyString(dir) ? findCleanupCandidates(dir) : invalidRequest()
  );
  ipcMain.handle(IPC.copyText, (_e, text: unknown) => {
    if (!isNonEmptyString(text)) return invalidRequest();
    clipboard.writeText(text);
    return ok();
  });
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

// Custom window icon (build/icon.png). It is not shipped inside the packaged
// app (files: dist/**), so on packaged builds this resolves to an empty image
// and Windows uses the exe icon instead — dev/portable get the real icon.
function windowIcon(): Electron.NativeImage | undefined {
  try {
    const img = nativeImage.createFromPath(path.join(app.getAppPath(), 'build', 'icon.png'));
    return img.isEmpty() ? undefined : img;
  } catch {
    return undefined;
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    icon: windowIcon(),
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

app.whenReady().then(async () => {
  // AFM-X uses its own custom top toolbar — remove the native application
  // menu (File/Edit/View/Window/Help). Native window controls remain.
  Menu.setApplicationMenu(null);
  registerIpc();
  void loadCopilotPreferences();
  // Restore the configured AI provider (if any) as the agent's provider and
  // register a real vision provider when the model supports vision. Also try
  // to auto-authenticate the vault session when "require auth after restart"
  // is disabled (the key is OS-encrypted, never plaintext).
  const aiStore = getAIProviderStore();
  if (aiStore) {
    try {
      await refreshAIRuntime(aiStore, localProvider);
      // Development-only diagnostics: what was persisted, what was restored,
      // and the resolved capability/auth state — never keys or secrets.
      if (!app.isPackaged) logAIProviderStartup(await aiStore.getStatus());
    } catch (err) {
      console.warn('[afm] AI runtime refresh failed:', err instanceof Error ? err.message : err);
    }
  }
  const vault = getVaultStore();
  if (vault) {
    await vault.tryAutoAuthenticate().catch(() => false);
  }
  createWindow();
  metricsMonitor.start();
  // Phase 14: automation scheduler (report-only by default; never auto-deletes).
  startAutomationScheduler((result) => broadcast(IPC.automationEvent, result));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      // start() is idempotent — restarts polling if it was stopped on close.
      metricsMonitor.start();
    }
  });
});

app.on('window-all-closed', () => {
  stopAllWatchers();
  setWatcherSender(null);
  metricsMonitor.stop();
  stopAutomationScheduler();
  if (process.platform !== 'darwin') app.quit();
});

app.on('quit', () => {
  stopAllWatchers();
  metricsMonitor.stop();
  stopAutomationScheduler();
});
