import { useVaultStore } from '../store/vaultStore';
import { explorerController } from './explorerController';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import type { VaultChangePasswordRequest, VaultLockRequest, VaultSettings, VaultUnlockRequest } from '../../shared/vaultTypes';

export const vaultController = {
  async refresh(): Promise<void> {
    const store = useVaultStore.getState();
    const [status, items, settings] = await Promise.all([
      filesystemService.vaultStatus(),
      filesystemService.vaultList(),
      filesystemService.vaultSettings()
    ]);
    if (status.ok) store.setStatus(status.data ?? null);
    if (items.ok) store.setItems(items.data ?? []);
    if (settings.ok) store.setSettings(settings.data ?? null);
    store.setLoaded(true);
  },

  async lock(request: VaultLockRequest): Promise<boolean> {
    useVaultStore.getState().setBusy(true);
    useVaultStore.getState().setError(null);
    try {
      const res = await filesystemService.vaultLock(request);
      if (!res.ok || !res.data) {
        useVaultStore.getState().setError(res.error ?? 'Lock failed.');
        eventBus.emit('OperationFailed', { operation: 'Lock', error: res.error ?? 'Lock failed.' });
        return false;
      }
      const { succeeded, failed } = res.data;
      if (failed.length > 0) {
        eventBus.emit('OperationFailed', {
          operation: 'Lock',
          error: `${failed.length} item(s) could not be locked: ${failed[0].error}`
        });
      }
      if (succeeded.length > 0) {
        eventBus.emit('VaultChanged', {});
        // Refresh the current listing so the new locked placeholders appear
        // (or the restored originals reappear after unlock).
        await explorerController.refresh();
        await this.refresh();
      }
      return succeeded.length > 0;
    } finally {
      useVaultStore.getState().setBusy(false);
    }
  },

  async unlock(request: VaultUnlockRequest): Promise<boolean> {
    useVaultStore.getState().setBusy(true);
    useVaultStore.getState().setError(null);
    try {
      const res = await filesystemService.vaultUnlock(request);
      if (!res.ok || !res.data) {
        useVaultStore.getState().setError(res.error ?? 'Unlock failed.');
        eventBus.emit('OperationFailed', { operation: 'Unlock', error: res.error ?? 'Unlock failed.' });
        return false;
      }
      const { succeeded, failed } = res.data;
      if (failed.length > 0) {
        eventBus.emit('OperationFailed', {
          operation: 'Unlock',
          error: `${failed.length} item(s) could not be restored: ${failed[0].error}`
        });
      }
      if (succeeded.length > 0) {
        eventBus.emit('VaultChanged', {});
        await explorerController.refresh();
        await this.refresh();
      }
      return succeeded.length > 0;
    } finally {
      useVaultStore.getState().setBusy(false);
    }
  },

  async authenticate(password: string): Promise<boolean> {
    const res = await filesystemService.vaultAuthenticate(password);
    if (!res.ok) {
      useVaultStore.getState().setError(res.error ?? 'Authentication failed.');
      return false;
    }
    const authenticated = res.data?.authenticated === true;
    if (authenticated) await this.refresh();
    else useVaultStore.getState().setError('Incorrect password.');
    return authenticated;
  },

  /**
   * Create or change the vault master password. Returns null on success, or the
   * honest error message to show inline (the main process is authoritative).
   */
  async changePassword(request: VaultChangePasswordRequest): Promise<string | null> {
    useVaultStore.getState().setBusy(true);
    useVaultStore.getState().setError(null);
    try {
      const res = await filesystemService.vaultChangePassword(request);
      if (res.ok && res.data) {
        useVaultStore.getState().setStatus(res.data);
        await this.refresh();
        return null;
      }
      const msg = res.error ?? 'Vault password could not be changed. Your existing password is still active.';
      useVaultStore.getState().setError(msg);
      return msg;
    } finally {
      useVaultStore.getState().setBusy(false);
    }
  },

  /**
   * Safe reset of an INITIALIZED, EMPTY vault (forgotten password). Returns
   * null on success or the honest error to show inline. The main process
   * enforces every safety gate (zero entries, no blobs, no pending work).
   */
  async resetEmpty(): Promise<string | null> {
    useVaultStore.getState().setBusy(true);
    useVaultStore.getState().setError(null);
    try {
      const res = await filesystemService.vaultResetEmpty();
      if (res.ok && res.data) {
        useVaultStore.getState().setStatus(res.data);
        await this.refresh();
        return null;
      }
      const msg = res.error ?? 'Could not reset the empty vault.';
      useVaultStore.getState().setError(msg);
      return msg;
    } finally {
      useVaultStore.getState().setBusy(false);
    }
  },

  async saveSettings(patch: Partial<VaultSettings>): Promise<boolean> {
    const current = useVaultStore.getState().settings;
    if (!current) return false;
    const merged: VaultSettings = { ...current, ...patch };
    const res = await filesystemService.vaultSaveSettings(merged);
    if (res.ok && res.data) {
      useVaultStore.getState().setSettings(res.data);
      await this.refresh();
      return true;
    }
    useVaultStore.getState().setError(res.error ?? 'Could not save vault settings.');
    return false;
  }
};
