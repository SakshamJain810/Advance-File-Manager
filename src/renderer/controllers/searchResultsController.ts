import { filesystemService } from '../services/filesystemService';
import { useSearchResultsStore } from '../store/searchResultsStore';
import { useSettingsStore } from '../store/settingsStore';
import { useExplorerStore } from '../store/explorerStore';
import { useToastStore } from '../store/toastStore';
import { eventBus } from '../core/eventBus';
import { explorerController } from './explorerController';
import { buildResultCollection } from '../agent/resultBuilder';
import type { AgentRequest, AgentResponse } from '../../shared/agentTypes';
import type { FileEntry } from '../../shared/types';

// ---------------------------------------------------------------------------
// Agent Search Results controller.
//
// Presents completed agent responses as a virtual result workspace (references
// to real paths — never copies/moves the originals) and performs user actions
// on those results through the SAME safe pipeline as the Explorer:
// Controller → filesystemService → typed Bridge → IPC → main-process safety.
// Destructive actions still require confirmation.
// ---------------------------------------------------------------------------

function parentDir(path: string): string {
  const idx = path.replace(/[\\/]+$/, '').search(/[\\/][^\\/]*$/);
  return idx > 0 ? path.replace(/[\\/]+$/, '').slice(0, idx) : path;
}

export const searchResultsController = {
  /** Present a completed agent response as a result workspace (if it has results). */
  present(response: AgentResponse, request: AgentRequest): void {
    const store = useSearchResultsStore.getState();
    const collection = buildResultCollection(response, request);
    if (collection) {
      store.setCollection(collection);
      store.setLastSummary(response.message);
    } else {
      // Nothing to show as a workspace — keep the summary but drop stale results.
      store.setLastSummary(response.message);
      if (store.isShowing) store.setCollection(null);
    }
  },

  /** Show the results workspace in the Explorer area. */
  open(): void {
    useSearchResultsStore.getState().setShowing(true);
  },

  /** Hide the workspace and return to the previous folder. */
  close(): void {
    useSearchResultsStore.getState().setShowing(false);
  },

  /** Clear the result collection entirely. */
  clear(): void {
    useSearchResultsStore.getState().clear();
  },

  /** Re-run the search that produced the current collection. */
  async refresh(): Promise<void> {
    const c = useSearchResultsStore.getState().collection;
    if (!c) return;
    const { agentController } = await import('./agentController');
    await agentController.submit(c.query);
  },

  // ---------- Selection ----------
  selectSingle(path: string): void {
    useSearchResultsStore.getState().setSelection([path]);
    eventBus.emit('PreviewChanged', { path });
  },

  toggleSelection(path: string): void {
    const s = useSearchResultsStore.getState();
    const next = s.selectedPaths.includes(path)
      ? s.selectedPaths.filter((p) => p !== path)
      : [...s.selectedPaths, path];
    s.setSelection(next);
    eventBus.emit('PreviewChanged', { path: next[next.length - 1] ?? null });
  },

  rangeSelection(anchorPath: string, path: string): void {
    const s = useSearchResultsStore.getState();
    const c = s.collection;
    if (!c) return;
    const a = c.entries.findIndex((e) => e.path === anchorPath);
    const b = c.entries.findIndex((e) => e.path === path);
    if (a === -1 || b === -1) {
      s.setSelection([path]);
      return;
    }
    const [from, to] = a < b ? [a, b] : [b, a];
    const next = c.entries.slice(from, to + 1).map((e) => e.path);
    s.setSelection(next);
    eventBus.emit('PreviewChanged', { path: next[next.length - 1] ?? null });
  },

  clearSelection(): void {
    useSearchResultsStore.getState().setSelection([]);
    eventBus.emit('PreviewChanged', { path: null });
  },

  // ---------- Safe file operations (existing pipeline) ----------
  /** DELETE — safe default: move to the Windows Recycle Bin (reversible). */
  async deleteSelection(): Promise<void> {
    const s = useSearchResultsStore.getState();
    const paths = s.selectedPaths;
    if (paths.length === 0) return;
    const confirmDelete = useSettingsStore.getState().settings?.confirmDelete ?? true;
    if (confirmDelete) {
      const noun = paths.length === 1 ? '1 item' : `${paths.length} items`;
      if (!window.confirm(`Move ${noun} to the Recycle Bin?`)) return;
    }
    const res = await filesystemService.trashEntries(paths);
    if (!res.ok) {
      useToastStore.getState().push('error', 'Delete failed', res.error);
      return;
    }
    const moved = res.data?.moved ?? [];
    if (moved.length > 0) {
      eventBus.emit('FilesDeleted', { paths: moved });
      s.removePaths(moved);
    }
    const failed = res.data?.failed ?? [];
    if (failed.length > 0) {
      useToastStore.getState().push(
        'error',
        `${failed.length} item(s) could not be moved to the Recycle Bin`,
        failed[0].error
      );
    }
  },

  /** PERMANENT DELETE — explicit high-risk path, extra confirmation. */
  async deletePermanentlySelection(): Promise<void> {
    const s = useSearchResultsStore.getState();
    const paths = s.selectedPaths;
    if (paths.length === 0) return;
    const noun = paths.length === 1 ? '1 item' : `${paths.length} items`;
    if (!window.confirm(`PERMANENTLY delete ${noun}?\n\nThis skips the Recycle Bin and cannot be undone.`)) return;
    const res = await filesystemService.deleteEntries(paths);
    if (!res.ok) {
      useToastStore.getState().push('error', 'Delete failed', res.error);
      return;
    }
    eventBus.emit('FilesDeleted', { paths });
    s.removePaths(paths);
  },

  async duplicateSelection(): Promise<void> {
    const s = useSearchResultsStore.getState();
    const paths = s.selectedPaths;
    if (paths.length === 0) return;
    const res = await filesystemService.duplicateEntries(paths);
    if (!res.ok || !res.data) {
      useToastStore.getState().push('error', 'Duplicate failed', res.error);
      return;
    }
    eventBus.emit('FilesDuplicated', { paths, created: res.data.created });
  },

  copySelection(): void {
    const paths = useSearchResultsStore.getState().selectedPaths;
    if (paths.length === 0) return;
    useExplorerStore.getState().setClipboard('copy', paths);
    eventBus.emit('ClipboardUpdated', { operation: 'copy', paths });
  },

  cutSelection(): void {
    const paths = useSearchResultsStore.getState().selectedPaths;
    if (paths.length === 0) return;
    useExplorerStore.getState().setClipboard('cut', paths);
    eventBus.emit('ClipboardUpdated', { operation: 'cut', paths });
  },

  beginRename(path: string): void {
    useSearchResultsStore.getState().setRenaming(path);
  },

  cancelRename(): void {
    useSearchResultsStore.getState().setRenaming(null);
  },

  async commitRename(path: string, newName: string): Promise<void> {
    useSearchResultsStore.getState().setRenaming(null);
    const res = await filesystemService.renameEntry(path, newName);
    if (!res.ok || !res.data) {
      useToastStore.getState().push('error', 'Rename failed', res.error);
      return;
    }
    eventBus.emit('FileRenamed', { oldPath: path, newPath: res.data });
    useSearchResultsStore.getState().applyRename(path, res.data);
  },

  // ---------- Open / open location ----------
  /** OPEN: folders navigate into them; files open with the OS default app. */
  async openEntry(entry: FileEntry): Promise<void> {
    if (entry.kind === 'directory') {
      this.close();
      await explorerController.openDirectory(entry.path);
      return;
    }
    const res = await filesystemService.openPath(entry.path);
    if (!res.ok) {
      useToastStore.getState().push('error', 'Could not open file', res.error);
    }
  },

  /** OPEN LOCATION: navigate the Explorer to the original parent folder. */
  async openLocation(entry: FileEntry): Promise<void> {
    this.close();
    const parent = parentDir(entry.path);
    await explorerController.openDirectory(parent);
    useExplorerStore.getState().setActiveSelection([entry.path]);
  }
};
