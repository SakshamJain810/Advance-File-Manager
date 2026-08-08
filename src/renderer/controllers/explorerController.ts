import { useExplorerStore } from '../store/explorerStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';

function fail(operation: string, error: string | undefined): void {
  const message = error ?? 'Unknown error.';
  useExplorerStore.getState().setError(message);
  eventBus.emit('OperationFailed', { operation, error: message });
}

async function loadDirectory(dir: string, selectPaths?: string[]): Promise<void> {
  const store = useExplorerStore.getState();
  store.setLoading(true);
  const res = await filesystemService.listDirectory(dir);
  if (!res.ok || !res.data) {
    fail('ListDirectory', res.error);
    store.setLoading(false);
    return;
  }
  store.setEntries(res.data);
  store.setLoading(false);
  store.setError(null);
  if (selectPaths) {
    const names = new Set(res.data.map((e) => e.path));
    store.setSelection(selectPaths.filter((p) => names.has(p)));
  }
  eventBus.emit('DirectoryLoaded', { path: dir, entries: res.data });
}

export const explorerController = {
  async initialize(): Promise<void> {
    const res = await filesystemService.getHomeDirectory();
    if (res.ok && res.data) {
      useExplorerStore.getState().setDirectory(res.data);
      await loadDirectory(res.data);
    } else {
      fail('Initialize', res.error);
    }
  },

  async openDirectory(dir: string): Promise<void> {
    useExplorerStore.getState().setDirectory(dir);
    await loadDirectory(dir);
  },

  async goUp(): Promise<void> {
    const { currentDir } = useExplorerStore.getState();
    if (!currentDir) return;
    const trimmed = currentDir.replace(/[\\/]+$/, '');
    const idx = trimmed.search(/[\\/][^\\/]*$/);
    if (idx <= 0) return;
    await this.openDirectory(trimmed.slice(0, idx));
  },

  async refresh(selectPaths?: string[]): Promise<void> {
    const { currentDir } = useExplorerStore.getState();
    if (currentDir) await loadDirectory(currentDir, selectPaths);
  },

  selectSingle(path: string): void {
    useExplorerStore.getState().setSelection([path]);
  },

  toggleSelection(path: string): void {
    const { selectedPaths, setSelection } = useExplorerStore.getState();
    setSelection(
      selectedPaths.includes(path)
        ? selectedPaths.filter((p) => p !== path)
        : [...selectedPaths, path]
    );
  },

  rangeSelection(anchorPath: string, path: string): void {
    const { entries, setSelection } = useExplorerStore.getState();
    const a = entries.findIndex((e) => e.path === anchorPath);
    const b = entries.findIndex((e) => e.path === path);
    if (a === -1 || b === -1) {
      setSelection([path]);
      return;
    }
    const [from, to] = a < b ? [a, b] : [b, a];
    setSelection(entries.slice(from, to + 1).map((e) => e.path));
  },

  clearSelection(): void {
    useExplorerStore.getState().setSelection([]);
  },

  copySelection(): void {
    const { selectedPaths, setClipboard } = useExplorerStore.getState();
    if (selectedPaths.length === 0) return;
    setClipboard('copy', selectedPaths);
    eventBus.emit('ClipboardUpdated', { operation: 'copy', paths: selectedPaths });
  },

  cutSelection(): void {
    const { selectedPaths, setClipboard } = useExplorerStore.getState();
    if (selectedPaths.length === 0) return;
    setClipboard('cut', selectedPaths);
    eventBus.emit('ClipboardUpdated', { operation: 'cut', paths: selectedPaths });
  },

  async paste(destinationDir?: string): Promise<void> {
    const store = useExplorerStore.getState();
    const dest = destinationDir ?? store.currentDir;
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

  async deleteSelection(): Promise<void> {
    const { selectedPaths } = useExplorerStore.getState();
    if (selectedPaths.length === 0) return;
    const noun = selectedPaths.length === 1 ? '1 item' : `${selectedPaths.length} items`;
    if (!window.confirm(`Permanently delete ${noun}?`)) return;
    const res = await filesystemService.deleteEntries(selectedPaths);
    if (!res.ok) {
      fail('Delete', res.error);
      return;
    }
    eventBus.emit('FilesDeleted', { paths: selectedPaths });
    useExplorerStore.getState().setSelection([]);
    await this.refresh();
  },

  async duplicateSelection(): Promise<void> {
    const { selectedPaths } = useExplorerStore.getState();
    if (selectedPaths.length === 0) return;
    const res = await filesystemService.duplicateEntries(selectedPaths);
    if (!res.ok || !res.data) {
      fail('Duplicate', res.error);
      return;
    }
    eventBus.emit('FilesDuplicated', { paths: selectedPaths, created: res.data.created });
    await this.refresh(res.data.created);
  },

  beginRename(path: string): void {
    useExplorerStore.getState().setRenamingPath(path);
  },

  cancelRename(): void {
    useExplorerStore.getState().setRenamingPath(null);
  },

  async commitRename(path: string, newName: string): Promise<void> {
    const store = useExplorerStore.getState();
    store.setRenamingPath(null);
    const res = await filesystemService.renameEntry(path, newName);
    if (!res.ok || !res.data) {
      fail('Rename', res.error);
      return;
    }
    eventBus.emit('FileRenamed', { oldPath: path, newPath: res.data });
    await this.refresh([res.data]);
  }
};
