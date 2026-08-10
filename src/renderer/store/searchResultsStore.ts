import { create } from 'zustand';
import type { AgentResultCollection } from '../../shared/agentTypes';
import type { FileEntry } from '../../shared/types';

/**
 * Session-oriented Agent Search Results workspace.
 *
 * Holds a virtual collection of *references* to real filesystem items returned
 * by an agent search/analysis. Nothing here ever copies, moves or duplicates
 * user files — the entries are plain path references. The workspace stays
 * available until cleared or replaced by a newer agent request.
 */
interface SearchResultsState {
  /** Active result collection (null = none). */
  collection: AgentResultCollection | null;
  /** True when the Explorer should show the results workspace instead of a folder. */
  isShowing: boolean;
  /** Paths selected inside the results workspace. */
  selectedPaths: string[];
  /** Path being renamed inside the results workspace. */
  renamingPath: string | null;
  /** Natural-language summary of the last completed agent request. */
  lastSummary: string | null;

  setCollection(collection: AgentResultCollection | null): void;
  setShowing(showing: boolean): void;
  setSelection(paths: string[]): void;
  setRenaming(path: string | null): void;
  setLastSummary(summary: string | null): void;
  /** Remove entries by path (after a real delete/move on the originals). */
  removePaths(paths: string[]): void;
  /** Replace an entry's path/name (after a real rename). */
  applyRename(oldPath: string, newPath: string): void;
  clear(): void;
}

export const useSearchResultsStore = create<SearchResultsState>()((set, get) => ({
  collection: null,
  isShowing: false,
  selectedPaths: [],
  renamingPath: null,
  lastSummary: null,

  setCollection: (collection) =>
    set({
      collection,
      selectedPaths: [],
      renamingPath: null,
      // A fresh collection implies the workspace should be viewable.
      isShowing: Boolean(collection)
    }),

  setShowing: (isShowing) => set({ isShowing }),

  setSelection: (selectedPaths) => set({ selectedPaths }),

  setRenaming: (renamingPath) => set({ renamingPath }),

  setLastSummary: (lastSummary) => set({ lastSummary }),

  removePaths: (paths) => {
    const removed = new Set(paths);
    const c = get().collection;
    if (!c) return;
    const entries = c.entries.filter((e) => !removed.has(e.path));
    const dupGroups = c.duplicateGroups
      ? c.duplicateGroups
          .map((g) => ({ ...g, files: g.files.filter((f) => !removed.has(f.path)) }))
          .filter((g) => g.files.length > 1)
      : undefined;
    set({
      collection: { ...c, entries, duplicateGroups: dupGroups, count: entries.length },
      selectedPaths: get().selectedPaths.filter((p) => !removed.has(p))
    });
  },

  applyRename: (oldPath, newPath) => {
    const c = get().collection;
    if (!c) return;
    const rename = (e: FileEntry): FileEntry => (e.path === oldPath ? { ...e, path: newPath, name: newPath.split(/[\\/]/).pop() ?? e.name } : e);
    const entries = c.entries.map(rename);
    const dupGroups = c.duplicateGroups
      ? c.duplicateGroups.map((g) => ({ ...g, files: g.files.map(rename) }))
      : undefined;
    set({
      collection: { ...c, entries, duplicateGroups: dupGroups },
      selectedPaths: get().selectedPaths.map((p) => (p === oldPath ? newPath : p))
    });
  },

  clear: () =>
    set({
      collection: null,
      isShowing: false,
      selectedPaths: [],
      renamingPath: null,
      lastSummary: null
    })
}));

// Convenience selectors for the future UI.
export function useActiveResults(): AgentResultCollection | null {
  return useSearchResultsStore((s) => s.collection);
}
