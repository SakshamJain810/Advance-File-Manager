import { create } from 'zustand';

export type ViewMode = 'grid' | 'list' | 'details';
export type SortKey = 'name' | 'kind' | 'size' | 'modified' | 'created';
export type SortDir = 'asc' | 'desc';
export type GroupBy = 'none' | 'type' | 'size' | 'date' | 'extension';

/** Columns the Details view can show (each backed by real OS data). */
export type DetailsColumnKey = 'name' | 'type' | 'size' | 'modified' | 'created' | 'accessed' | 'extension' | 'path';

export const DETAILS_COLUMN_LABELS: Record<DetailsColumnKey, string> = {
  name: 'Name',
  type: 'Type',
  size: 'Size',
  modified: 'Date Modified',
  created: 'Date Created',
  accessed: 'Date Accessed',
  extension: 'Extension',
  path: 'Path'
};

const DEFAULT_DETAILS_COLUMNS: Record<DetailsColumnKey, boolean> = {
  name: true,
  type: true,
  size: true,
  modified: true,
  created: true,
  accessed: false,
  extension: false,
  path: false
};

interface ViewState {
  viewMode: ViewMode;
  sortKey: SortKey;
  sortDir: SortDir;
  /** Client-side name filter applied to visible entries. */
  filter: string;
  /** Group-by key for the entry list (real data only). */
  groupBy: GroupBy;
  /** When false, file extensions are hidden in the display. */
  showExtensions: boolean;
  /** Details-view column visibility (persisted locally). */
  detailsColumns: Record<DetailsColumnKey, boolean>;
  agentPanelOpen: boolean;
  sidebarCollapsed: boolean;
  /** Home directory resolved at startup (for sidebar MAIN shortcuts). */
  homeDir: string;
  /** Incremented to ask the agent panel to focus its chat input. */
  agentFocusTick: number;

  setViewMode(mode: ViewMode): void;
  setSortKey(key: SortKey): void;
  toggleSortDir(): void;
  setFilter(filter: string): void;
  setGroupBy(groupBy: GroupBy): void;
  setShowExtensions(show: boolean): void;
  setDetailsColumn(key: DetailsColumnKey, show: boolean): void;
  setAgentPanelOpen(open: boolean): void;
  toggleAgentPanel(): void;
  requestAgentFocus(): void;
  setSidebarCollapsed(collapsed: boolean): void;
  toggleSidebar(): void;
  setHomeDir(dir: string): void;
}

const STORAGE_KEY = 'afm-x.view-prefs';

interface PersistedPrefs {
  viewMode?: ViewMode;
  sortKey?: SortKey;
  sortDir?: SortDir;
  groupBy?: GroupBy;
  showExtensions?: boolean;
  detailsColumns?: Record<string, boolean>;
}

function loadPrefs(): PersistedPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as PersistedPrefs;
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function persist(state: {
  viewMode: ViewMode;
  sortKey: SortKey;
  sortDir: SortDir;
  groupBy: GroupBy;
  showExtensions: boolean;
  detailsColumns: Record<DetailsColumnKey, boolean>;
}): void {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        viewMode: state.viewMode,
        sortKey: state.sortKey,
        sortDir: state.sortDir,
        groupBy: state.groupBy,
        showExtensions: state.showExtensions,
        detailsColumns: state.detailsColumns
      })
    );
  } catch {
    // storage unavailable — preferences simply won't persist
  }
}

function loadDetailsColumns(persisted?: Record<string, boolean>): Record<DetailsColumnKey, boolean> {
  const out = { ...DEFAULT_DETAILS_COLUMNS };
  if (!persisted || typeof persisted !== 'object') return out;
  for (const key of Object.keys(DEFAULT_DETAILS_COLUMNS) as DetailsColumnKey[]) {
    if (typeof persisted[key] === 'boolean') out[key] = persisted[key];
  }
  return out;
}

const prefs = loadPrefs();

export const useViewStore = create<ViewState>()((set, get) => ({
  viewMode: prefs.viewMode ?? 'grid',
  sortKey: prefs.sortKey ?? 'name',
  sortDir: prefs.sortDir ?? 'asc',
  filter: '',
  groupBy: prefs.groupBy ?? 'none',
  showExtensions: prefs.showExtensions ?? true,
  detailsColumns: loadDetailsColumns(prefs.detailsColumns),
  agentPanelOpen: true,
  sidebarCollapsed: false,
  homeDir: '',
  agentFocusTick: 0,

  setViewMode: (viewMode) => {
    set({ viewMode });
    persist(get());
  },
  setSortKey: (sortKey) => {
    set({ sortKey });
    persist(get());
  },
  toggleSortDir: () => {
    set({ sortDir: get().sortDir === 'asc' ? 'desc' : 'asc' });
    persist(get());
  },
  setFilter: (filter) => set({ filter }),
  setGroupBy: (groupBy) => {
    set({ groupBy });
    persist(get());
  },
  setShowExtensions: (showExtensions) => {
    set({ showExtensions });
    persist(get());
  },
  setDetailsColumn: (key, show) => {
    set({ detailsColumns: { ...get().detailsColumns, [key]: show } });
    persist(get());
  },
  setAgentPanelOpen: (agentPanelOpen) => set({ agentPanelOpen }),
  toggleAgentPanel: () => set({ agentPanelOpen: !get().agentPanelOpen }),
  requestAgentFocus: () => set({ agentPanelOpen: true, agentFocusTick: get().agentFocusTick + 1 }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
  setHomeDir: (homeDir) => set({ homeDir })
}));
