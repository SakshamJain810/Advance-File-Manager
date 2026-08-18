import { create } from 'zustand';
import type { ClipboardOperation, FileEntry } from '../../shared/types';

export interface ExplorerTab {
  id: string;
  currentDir: string;
  entries: FileEntry[];
  loading: boolean;
  error: string | null;
  selectedPaths: string[];
  renamingPath: string | null;
  back: string[];
  forward: string[];
}

/** A tab that was closed, kept so it can be reopened (Ctrl+Shift+T). */
export interface ClosedTab {
  id: string;
  dir: string;
}

interface ExplorerState {
  tabs: ExplorerTab[];
  activeTabId: string | null;
  clipboardOperation: ClipboardOperation | null;
  clipboardPaths: string[];
  /** Recently closed tabs (dir + id), newest first, capped. */
  closedTabs: ClosedTab[];

  // Tab lifecycle
  openTab(dir: string): string;
  closeTab(id: string): void;
  activateTab(id: string): void;
  duplicateTab(id: string): string | null;
  /** Reopen the most recently closed tab's folder (no-op when none). */
  reopenClosedTab(): string | null;

  // Active tab operations (no-ops when no active tab)
  setActiveDir(dir: string): void;
  setActiveEntries(entries: FileEntry[]): void;
  setActiveLoading(loading: boolean): void;
  setActiveError(error: string | null): void;
  setActiveSelection(paths: string[]): void;
  setActiveRenaming(path: string | null): void;
  setActiveTabTitle(dir: string): void;

  // History
  navigateActiveTo(dir: string): void;
  goBackActive(): string | null;
  goForwardActive(): string | null;

  // Global clipboard
  setClipboard(operation: ClipboardOperation, paths: string[]): void;
  clearClipboard(): void;
}

const MAX_CLOSED_TABS = 10;

const initial: Pick<ExplorerState, 'tabs' | 'activeTabId' | 'clipboardOperation' | 'clipboardPaths' | 'closedTabs'> = {
  tabs: [],
  activeTabId: null,
  clipboardOperation: null,
  clipboardPaths: [],
  closedTabs: []
};

function newTab(dir: string): ExplorerTab {
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    currentDir: dir,
    entries: [],
    loading: false,
    error: null,
    selectedPaths: [],
    renamingPath: null,
    back: [],
    forward: []
  };
}

function updateActive(state: ExplorerState, patch: Partial<ExplorerTab>): Pick<ExplorerState, 'tabs'> {
  if (!state.activeTabId) return { tabs: state.tabs };
  return {
    tabs: state.tabs.map((t) => (t.id === state.activeTabId ? { ...t, ...patch } : t))
  };
}

export const useExplorerStore = create<ExplorerState>()((set, get) => ({
  ...initial,

  openTab: (dir) => {
    const tab = newTab(dir);
    set((s) => ({ tabs: [...s.tabs, tab], activeTabId: tab.id }));
    return tab.id;
  },

  closeTab: (id) =>
    set((s) => {
      const closed = s.tabs.find((t) => t.id === id);
      const tabs = s.tabs.filter((t) => t.id !== id);
      const activeTabId = s.activeTabId === id ? (tabs.length > 0 ? tabs[tabs.length - 1].id : null) : s.activeTabId;
      const closedTabs = closed
        ? [{ id: closed.id, dir: closed.currentDir }, ...s.closedTabs].slice(0, MAX_CLOSED_TABS)
        : s.closedTabs;
      return { tabs, activeTabId, closedTabs };
    }),

  reopenClosedTab: () => {
    const s = get();
    const last = s.closedTabs[0];
    if (!last) return null;
    const id = s.openTab(last.dir);
    set({ closedTabs: s.closedTabs.slice(1) });
    return id;
  },

  activateTab: (id) => set({ activeTabId: id }),

  duplicateTab: (id) => {
    const s = get();
    const src = s.tabs.find((t) => t.id === id);
    if (!src) return null;
    const copy: ExplorerTab = {
      ...newTab(src.currentDir),
      entries: src.entries,
      selectedPaths: [...src.selectedPaths],
      back: [...src.back],
      forward: [...src.forward],
      error: src.error,
      loading: src.loading
    };
    set((prev) => ({ tabs: [...prev.tabs, copy], activeTabId: copy.id }));
    return copy.id;
  },

  setActiveDir: (dir) =>
    set((s) => updateActive(s, { currentDir: dir, selectedPaths: [], renamingPath: null, error: null })),

  setActiveEntries: (entries) => set((s) => updateActive(s, { entries })),

  setActiveLoading: (loading) => set((s) => updateActive(s, { loading })),

  setActiveError: (error) => set((s) => updateActive(s, { error })),

  setActiveSelection: (selectedPaths) => set((s) => updateActive(s, { selectedPaths })),

  setActiveRenaming: (renamingPath) => set((s) => updateActive(s, { renamingPath })),

  setActiveTabTitle: (dir) => set((s) => updateActive(s, { currentDir: dir })),

  navigateActiveTo: (dir) =>
    set((s) => {
      const t = s.tabs.find((x) => x.id === s.activeTabId);
      if (!t) return { tabs: s.tabs };
      const updated: ExplorerTab = {
        ...t,
        back: [...t.back, t.currentDir].filter((p): p is string => Boolean(p)),
        forward: [],
        currentDir: dir,
        selectedPaths: [],
        renamingPath: null,
        error: null
      };
      return { tabs: s.tabs.map((x) => (x.id === t.id ? updated : x)) };
    }),

  goBackActive: () => {
    const s = get();
    const t = s.tabs.find((x) => x.id === s.activeTabId);
    if (!t || t.back.length === 0) return null;
    const prev = t.back[t.back.length - 1];
    const updated: ExplorerTab = {
      ...t,
      back: t.back.slice(0, -1),
      forward: [...t.forward, t.currentDir],
      currentDir: prev,
      selectedPaths: [],
      renamingPath: null,
      error: null
    };
    set({ tabs: s.tabs.map((x) => (x.id === t.id ? updated : x)) });
    return prev;
  },

  goForwardActive: () => {
    const s = get();
    const t = s.tabs.find((x) => x.id === s.activeTabId);
    if (!t || t.forward.length === 0) return null;
    const next = t.forward[t.forward.length - 1];
    const updated: ExplorerTab = {
      ...t,
      back: [...t.back, t.currentDir],
      forward: t.forward.slice(0, -1),
      currentDir: next,
      selectedPaths: [],
      renamingPath: null,
      error: null
    };
    set({ tabs: s.tabs.map((x) => (x.id === t.id ? updated : x)) });
    return next;
  },

  setClipboard: (operation, clipboardPaths) => set({ clipboardOperation: operation, clipboardPaths }),
  clearClipboard: () => set({ clipboardOperation: null, clipboardPaths: [] })
}));

// Convenience selector for the active tab.
export function useActiveTab(): ExplorerTab | null {
  return useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId) ?? null);
}
