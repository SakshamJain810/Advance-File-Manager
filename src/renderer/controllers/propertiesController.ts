import { filesystemService } from '../services/filesystemService';
import { usePropertiesStore } from '../store/propertiesStore';
import { useToastStore } from '../store/toastStore';

export const propertiesController = {
  open(path: string): void {
    usePropertiesStore.getState().open(path);
    void this.reload();
  },

  /** Open Properties and immediately compute the real SHA-256 hash. */
  openWithHash(path: string): void {
    usePropertiesStore.getState().open(path);
    void this.reload().then(() => {
      if (usePropertiesStore.getState().path === path) void this.calculateHash();
    });
  },

  close(): void {
    usePropertiesStore.getState().close();
  },

  async reload(): Promise<void> {
    const s = usePropertiesStore.getState();
    const path = s.path;
    if (!path) return;
    s.setLoading(true);
    s.setError(null);
    const res = await filesystemService.getFileProperties(path);
    if (usePropertiesStore.getState().path !== path) return; // closed meanwhile
    if (!res.ok || !res.data) {
      s.setError(res.error ?? 'Could not read properties.');
      return;
    }
    s.setProps(res.data);
    // Contextual preview: real image/text content when the format is
    // supported; anything else reports an honest "unavailable" reason.
    // Folders have no content preview — skip the IPC round-trip.
    if (res.data.kind === 'file') {
      void this.loadPreview(path);
    } else {
      s.setPreviewLoading(false);
    }
  },

  async loadPreview(path: string): Promise<void> {
    const s = usePropertiesStore.getState();
    if (s.path !== path) return;
    s.setPreview(null);
    s.setPreviewLoading(true);
    const res = await filesystemService.readPreview(path);
    if (usePropertiesStore.getState().path !== path) return; // closed / changed
    if (!res.ok || !res.data) {
      s.setPreviewLoading(false);
      return;
    }
    s.setPreview(res.data);
  },

  async calculateHash(): Promise<void> {
    const s = usePropertiesStore.getState();
    const path = s.path;
    if (!path || s.hashing) return;
    s.setHashing(true);
    s.setError(null);
    const res = await filesystemService.hashFile(path);
    if (usePropertiesStore.getState().path !== path) return;
    if (!res.ok || !res.data) {
      s.setError(res.error ?? 'Could not calculate the hash.');
      return;
    }
    s.setHash(res.data);
  },

  async copyText(text: string): Promise<void> {
    const res = await filesystemService.copyText(text);
    useToastStore.getState().push(res.ok ? 'success' : 'error', res.ok ? 'Copied' : 'Copy failed', res.ok ? undefined : res.error);
  }
};
