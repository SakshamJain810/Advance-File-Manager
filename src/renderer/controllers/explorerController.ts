import { useExplorerStore } from '../store/explorerStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import { useSettingsStore, DEFAULT_SETTINGS } from '../store/settingsStore';
import { useFavoritesStore } from '../store/favoritesStore';

export type DragPayload = { kind: 'afm-paths'; paths: string[] };
export const AFM_DND_MIME = 'application/x-afm-paths';

function fail(operation: string, error: string | undefined): void {
  const message = error ?? 'Unknown error.';
  useExplorerStore.getState().setActiveError(message);
  eventBus.emit('OperationFailed', { operation, error: message });
}

function activeCurrentDir(): string | null {
  const s = useExplorerStore.getState();
  const tab = s.tabs.find((t) => t.id === s.activeTabId);
  return tab ? tab.currentDir : null;
}

async function loadDirectory(dir: string, selectPaths?: string[]): Promise<void> {
  const store = useExplorerStore.getState();
  store.setActiveLoading(true);
  const res = await filesystemService.listDirectory(dir);
  if (!res.ok || !res.data) {
    fail('ListDirectory', res.error);
    store.setActiveLoading(false);
    return;
  }
  store.setActiveEntries(res.data);
  store.setActiveLoading(false);
  store.setActiveError(null);
  if (selectPaths) {
    const names = new Set(res.data.map((e) => e.path));
    store.setActiveSelection(selectPaths.filter((p) => names.has(p)));
  }
  eventBus.emit('DirectoryLoaded', { path: dir, entries: res.data });
}

export const explorerController = {
  async initialize(): Promise<void> {
    // Load settings first so we can honour the startup location.
    const [settingsRes, favRes] = await Promise.all([
      filesystemService.loadSettings(),
      filesystemService.loadFavorites()
    ]);
    const settings = settingsRes.ok && settingsRes.data ? settingsRes.data : DEFAULT_SETTINGS;
    useSettingsStore.getState().set(settings);
    if (favRes.ok && favRes.data) {
      useFavoritesStore.getState().setFavorites(favRes.data);
    }

    let startDir: string | null = null;
    if (settings.startupLocation === 'last' && settings.lastDirectory) {
      startDir = settings.lastDirectory;
    }
    if (!startDir) {
      const home = await filesystemService.getHomeDirectory();
      if (home.ok && home.data) {
        startDir = home.data;
      } else {
        fail('Initialize', home.error);
        return;
      }
    }

    // Open an initial tab on the start directory.
    const tabId = useExplorerStore.getState().openTab(startDir);
    useExplorerStore.getState().activateTab(tabId);
    await loadDirectory(startDir);
  },

  // ---------- Tabs ----------
  openNewTab(dir?: string): void {
    const current = activeCurrentDir();
    const target = dir ?? current;
    if (!target) return;
    const id = useExplorerStore.getState().openTab(target);
    useExplorerStore.getState().activateTab(id);
    void loadDirectory(target);
  },

  closeTab(id: string): void {
    useExplorerStore.getState().closeTab(id);
  },

  activateTab(id: string): void {
    useExplorerStore.getState().activateTab(id);
  },

  duplicateActiveTab(): void {
    const s = useExplorerStore.getState();
    if (s.activeTabId) {
      void s.duplicateTab(s.activeTabId);
    }
  },

  // ---------- Navigation ----------
  async openDirectory(dir: string): Promise<void> {
    if (!useExplorerStore.getState().activeTabId) {
      useExplorerStore.getState().openTab(dir);
      await loadDirectory(dir);
      return;
    }
    useExplorerStore.getState().navigateActiveTo(dir);
    eventBus.emit('FolderOpened', { path: dir });
    await loadDirectory(dir);
    // Persist last directory for "startupLocation: last" restores.
    const s = useSettingsStore.getState().settings;
    if (s && s.startupLocation === 'last' && s.lastDirectory !== dir) {
      useSettingsStore.getState().patch({ lastDirectory: dir });
      void filesystemService.saveSettings({ ...s, lastDirectory: dir });
    }
  },

  async openInNewTab(dir: string): Promise<void> {
    const id = useExplorerStore.getState().openTab(dir);
    useExplorerStore.getState().activateTab(id);
    await loadDirectory(dir);
  },

  async goBack(): Promise<void> {
    const prev = useExplorerStore.getState().goBackActive();
    if (prev) await loadDirectory(prev);
  },

  async goForward(): Promise<void> {
    const next = useExplorerStore.getState().goForwardActive();
    if (next) await loadDirectory(next);
  },

  async goUp(): Promise<void> {
    const current = activeCurrentDir();
    if (!current) return;
    const trimmed = current.replace(/[\\/]+$/, '');
    const idx = trimmed.search(/[\\/][^\\/]*$/);
    if (idx < 0) return;
    if (idx === 0) {
      // root of a drive; stay
      return;
    }
    await this.openDirectory(trimmed.slice(0, idx));
  },

  async refresh(selectPaths?: string[]): Promise<void> {
    const current = activeCurrentDir();
    if (current) await loadDirectory(current, selectPaths);
  },

  async browseTo(path: string): Promise<void> {
    // Open a directory path; if it is a file, open its parent and select it.
    const activeDir = activeCurrentDir();
    const parentFallback = activeDir ?? path;
    // Heuristic: if it has a file extension, treat as file and open parent dir.
    const hasExt = /\.[A-Za-z0-9]{1,8}$/.test(path);
    if (hasExt) {
      const parent = path.replace(/[\\/][^\\/]*$/, '');
      await this.openDirectory(parent);
      useExplorerStore.getState().setActiveSelection([path]);
    } else {
      await this.openDirectory(parentFallback === path ? path : path);
    }
  },

  // ---------- Selection ----------
  selectSingle(path: string): void {
    useExplorerStore.getState().setActiveSelection([path]);
    eventBus.emit('SelectionChanged', { paths: [path] });
    eventBus.emit('PreviewChanged', { path });
  },

  toggleSelection(path: string): void {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab) return;
    const next = tab.selectedPaths.includes(path)
      ? tab.selectedPaths.filter((p) => p !== path)
      : [...tab.selectedPaths, path];
    s.setActiveSelection(next);
    eventBus.emit('SelectionChanged', { paths: next });
    eventBus.emit('PreviewChanged', { path: next[next.length - 1] ?? null });
  },

  rangeSelection(anchorPath: string, path: string): void {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab) return;
    const a = tab.entries.findIndex((e) => e.path === anchorPath);
    const b = tab.entries.findIndex((e) => e.path === path);
    if (a === -1 || b === -1) {
      s.setActiveSelection([path]);
      return;
    }
    const [from, to] = a < b ? [a, b] : [b, a];
    const next = tab.entries.slice(from, to + 1).map((e) => e.path);
    s.setActiveSelection(next);
    eventBus.emit('SelectionChanged', { paths: next });
    eventBus.emit('PreviewChanged', { path: next[next.length - 1] ?? null });
  },

  clearSelection(): void {
    useExplorerStore.getState().setActiveSelection([]);
    eventBus.emit('SelectionChanged', { paths: [] });
    eventBus.emit('PreviewChanged', { path: null });
  },

  // ---------- Clipboard ----------
  copySelection(): void {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab || tab.selectedPaths.length === 0) return;
    s.setClipboard('copy', tab.selectedPaths);
    eventBus.emit('ClipboardUpdated', { operation: 'copy', paths: tab.selectedPaths });
  },

  cutSelection(): void {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab || tab.selectedPaths.length === 0) return;
    s.setClipboard('cut', tab.selectedPaths);
    eventBus.emit('ClipboardUpdated', { operation: 'cut', paths: tab.selectedPaths });
  },

  async paste(destinationDir?: string): Promise<void> {
    const store = useExplorerStore.getState();
    const tab = store.tabs.find((t) => t.id === store.activeTabId);
    if (!tab) return;
    const dest = destinationDir ?? tab.currentDir;
    const { clipboardOperation, clipboardPaths } = store;
    if (!dest || clipboardOperation === null || clipboardPaths.length === 0) return;

    if (clipboardOperation === 'copy') {
      const res = await filesystemService.copyEntries(clipboardPaths, dest);
      if (!res.ok || !res.data) {
        fail('Paste', res.error);
        return;
      }
      eventBus.emit('FilesCopied', { paths: clipboardPaths, destinationDir: dest });
      eventBus.emit('FilesPasted', { paths: res.data.pasted, destinationDir: dest });
      await this.refresh(res.data.pasted);
      if (dest !== tab.currentDir) {
        // destination may itself be visible elsewhere; keep it simple
      }
    } else {
      const res = await filesystemService.moveEntries(clipboardPaths, dest);
      if (!res.ok || !res.data) {
        fail('Paste', res.error);
        return;
      }
      store.clearClipboard();
      eventBus.emit('ClipboardUpdated', { operation: null, paths: [] });
      eventBus.emit('FilesMoved', { paths: clipboardPaths, destinationDir: dest });
      eventBus.emit('FilesPasted', { paths: res.data.pasted, destinationDir: dest });
      await this.refresh(res.data.pasted);
    }
  },

  // ---------- Operations ----------
  async deleteSelection(pathsOverride?: string[]): Promise<void> {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab) return;
    const paths = pathsOverride ?? tab.selectedPaths;
    if (paths.length === 0) return;
    const confirmDelete = useSettingsStore.getState().settings?.confirmDelete ?? true;
    if (confirmDelete) {
      const noun = paths.length === 1 ? '1 item' : `${paths.length} items`;
      if (!window.confirm(`Permanently delete ${noun}?`)) return;
    }
    const res = await filesystemService.deleteEntries(paths);
    if (!res.ok) {
      fail('Delete', res.error);
      return;
    }
    eventBus.emit('FilesDeleted', { paths });
    useExplorerStore.getState().setActiveSelection([]);
    await this.refresh();
  },

  async duplicateSelection(): Promise<void> {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab || tab.selectedPaths.length === 0) return;
    const res = await filesystemService.duplicateEntries(tab.selectedPaths);
    if (!res.ok || !res.data) {
      fail('Duplicate', res.error);
      return;
    }
    eventBus.emit('FilesDuplicated', { paths: tab.selectedPaths, created: res.data.created });
    await this.refresh(res.data.created);
  },

  beginRename(path: string): void {
    useExplorerStore.getState().setActiveRenaming(path);
  },

  cancelRename(): void {
    useExplorerStore.getState().setActiveRenaming(null);
  },

  async commitRename(path: string, newName: string): Promise<void> {
    useExplorerStore.getState().setActiveRenaming(null);
    const res = await filesystemService.renameEntry(path, newName);
    if (!res.ok || !res.data) {
      fail('Rename', res.error);
      return;
    }
    eventBus.emit('FileRenamed', { oldPath: path, newPath: res.data });
    await this.refresh([res.data]);
  },

  // ---------- Drag & Drop ----------
  decodeDragPayload(dt: DataTransfer | null): string[] | null {
    if (!dt) return null;
    const raw = dt.getData(AFM_DND_MIME);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as DragPayload;
      if (!parsed || parsed.kind !== 'afm-paths' || !Array.isArray(parsed.paths)) return null;
      return parsed.paths.filter((p): p is string => typeof p === 'string');
    } catch {
      return null;
    }
  },

  beginInternalDrag(paths: string[], dt: DataTransfer): void {
    const payload: DragPayload = { kind: 'afm-paths', paths };
    dt.setData(AFM_DND_MIME, JSON.stringify(payload));
    dt.effectAllowed = 'move';
  },

  beginOsDrag(paths: string[]): void {
    if (paths.length === 0) return;
    filesystemService.startFileDrag(paths);
  },

  isValidDropTarget(paths: string[], destDir: string, entriesLookup: (p: string) => string): string | null {
    if (paths.length === 0) return 'Nothing to move.';
    for (const p of paths) {
      if (p === destDir) return 'Cannot move a folder into itself.';
      // dest is inside source?  (recursive prevention)
      const srcNorm = p.replace(/[\\/]+$/, '');
      const destNorm = destDir.replace(/[\\/]+$/, '');
      if (destNorm.toLowerCase().startsWith(srcNorm.toLowerCase() + '\\')) {
        return 'Cannot move a folder into itself.';
      }
      // already in destination
      const parent = srcNorm.replace(/[\\/][^\\/]*$/, '');
      if (parent === destNorm) return 'Source is already in this folder.';
    }
    void entriesLookup;
    return null;
  },

  async dropMove(paths: string[], destDir: string): Promise<void> {
    const invalid = this.isValidDropTarget(paths, destDir, () => destDir);
    if (invalid) {
      fail('Move', invalid);
      return;
    }
    const res = await filesystemService.moveEntries(paths, destDir);
    if (!res.ok || !res.data) {
      fail('Move', res.error);
      return;
    }
    eventBus.emit('FilesMoved', { paths, destinationDir: destDir });
    await this.refresh();
  }
};
