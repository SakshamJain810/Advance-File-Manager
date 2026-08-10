import { filesystemService } from '../services/filesystemService';
import { useDrivesStore } from '../store/drivesStore';

export const drivesController = {
  async initialize(): Promise<void> {
    await this.loadDrives();
  },

  async loadDrives(): Promise<void> {
    const store = useDrivesStore.getState();
    store.setLoading(true);
    const res = await filesystemService.getDrives();
    if (res.ok && res.data) {
      store.setDrives(res.data);
    } else {
      store.setError(res.error ?? 'Could not discover drives.');
    }
    store.setLoading(false);
  },

  /** Refresh drive data (e.g. after a drive becomes available). */
  async refresh(): Promise<void> {
    await this.loadDrives();
  }
};
