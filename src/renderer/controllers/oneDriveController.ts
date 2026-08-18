import { filesystemService } from '../services/filesystemService';
import { useOneDriveStore } from '../store/oneDriveStore';

export const oneDriveController = {
  async initialize(): Promise<void> {
    await this.load();
  },

  /** Discover the real OneDrive root(s) of the current user (empty = none). */
  async load(): Promise<void> {
    const store = useOneDriveStore.getState();
    store.setLoading(true);
    const res = await filesystemService.getOneDriveLocations();
    if (res.ok && res.data) {
      store.setRoots(res.data);
    } else {
      // Honest: no discovery → no OneDrive entry (never fabricate one).
      store.setRoots([]);
      store.setError(res.error ?? 'Could not discover OneDrive.');
    }
    store.setLoading(false);
  }
};
