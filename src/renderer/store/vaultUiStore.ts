import { create } from 'zustand';

export interface LockModalState {
  /** Real paths to lock (from selection / context menu). */
  paths: string[];
}

export interface UnlockModalState {
  /** Vault ids to restore; empty = all items. */
  ids: string[];
  /** Human label for the unlock target. */
  label: string;
}

interface VaultUiState {
  lock: LockModalState | null;
  unlock: UnlockModalState | null;
  /** True when the shared Vault Password modal is open (VaultView + LockModal). */
  passwordOpen: boolean;

  openLock(paths: string[]): void;
  closeLock(): void;
  openUnlock(ids: string[], label: string): void;
  closeUnlock(): void;
  openPassword(): void;
  closePassword(): void;
}

export const useVaultUiStore = create<VaultUiState>()((set) => ({
  lock: null,
  unlock: null,
  passwordOpen: false,

  openLock: (paths) => set({ lock: { paths: [...new Set(paths)] } }),
  closeLock: () => set({ lock: null }),
  openUnlock: (ids, label) => set({ unlock: { ids, label } }),
  closeUnlock: () => set({ unlock: null }),
  openPassword: () => set({ passwordOpen: true }),
  closePassword: () => set({ passwordOpen: false })
}));
