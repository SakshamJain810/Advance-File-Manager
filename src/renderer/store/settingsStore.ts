import { create } from 'zustand';
import type { AppSettings } from '../../shared/types';

interface SettingsState {
  settings: AppSettings | null;
  loaded: boolean;
  error: string | null;

  set(settings: AppSettings): void;
  patch(partial: Partial<AppSettings>): void;
  setError(error: string | null): void;
  markLoaded(): void;
}

export const DEFAULT_SETTINGS: AppSettings = {
  showPreviewPanel: true,
  startupLocation: 'home',
  lastDirectory: null,
  confirmDelete: true,
  showHiddenFiles: false,
  showFileExtensions: true
};

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  settings: null,
  loaded: false,
  error: null,

  set: (settings) => set({ settings, loaded: true, error: null }),
  patch: (partial) => {
    const current = get().settings ?? DEFAULT_SETTINGS;
    set({ settings: { ...current, ...partial } });
  },
  setError: (error) => set({ error }),
  markLoaded: () => set({ loaded: true })
}));
