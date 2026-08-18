import { create } from 'zustand';
import type { VaultItem, VaultSettings, VaultStatus } from '../../shared/vaultTypes';

interface VaultState {
  status: VaultStatus | null;
  items: VaultItem[];
  settings: VaultSettings | null;
  loaded: boolean;
  busy: boolean;
  error: string | null;

  setStatus(status: VaultStatus | null): void;
  setItems(items: VaultItem[]): void;
  setSettings(settings: VaultSettings | null): void;
  setLoaded(loaded: boolean): void;
  setBusy(busy: boolean): void;
  setError(error: string | null): void;
  /** True when the session is authenticated (unlock won't need a password). */
  isAuthenticated(): boolean;
}

export const useVaultStore = create<VaultState>()((set, get) => ({
  status: null,
  items: [],
  settings: null,
  loaded: false,
  busy: false,
  error: null,

  setStatus: (status) => set({ status }),
  setItems: (items) => set({ items }),
  setSettings: (settings) => set({ settings }),
  setLoaded: (loaded) => set({ loaded }),
  setBusy: (busy) => set({ busy }),
  setError: (error) => set({ error }),
  isAuthenticated: () => get().status?.authenticated === true
}));
