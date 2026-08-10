import { create } from 'zustand';

export type ViewMode = 'grid' | 'list';
export type SortKey = 'name' | 'kind' | 'size' | 'modified';
export type SortDir = 'asc' | 'desc';

interface ViewState {
  viewMode: ViewMode;
  sortKey: SortKey;
  sortDir: SortDir;
  /** Client-side name filter applied to visible entries. */
  filter: string;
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
  setAgentPanelOpen(open: boolean): void;
  toggleAgentPanel(): void;
  requestAgentFocus(): void;
  setSidebarCollapsed(collapsed: boolean): void;
  toggleSidebar(): void;
  setHomeDir(dir: string): void;
}

export const useViewStore = create<ViewState>()((set, get) => ({
  viewMode: 'grid',
  sortKey: 'name',
  sortDir: 'asc',
  filter: '',
  agentPanelOpen: true,
  sidebarCollapsed: false,
  homeDir: '',
  agentFocusTick: 0,

  setViewMode: (viewMode) => set({ viewMode }),
  setSortKey: (sortKey) => set({ sortKey }),
  toggleSortDir: () => set({ sortDir: get().sortDir === 'asc' ? 'desc' : 'asc' }),
  setFilter: (filter) => set({ filter }),
  setAgentPanelOpen: (agentPanelOpen) => set({ agentPanelOpen }),
  toggleAgentPanel: () => set({ agentPanelOpen: !get().agentPanelOpen }),
  requestAgentFocus: () => set({ agentPanelOpen: true, agentFocusTick: get().agentFocusTick + 1 }),
  setSidebarCollapsed: (sidebarCollapsed) => set({ sidebarCollapsed }),
  toggleSidebar: () => set({ sidebarCollapsed: !get().sidebarCollapsed }),
  setHomeDir: (homeDir) => set({ homeDir })
}));
