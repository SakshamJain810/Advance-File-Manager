import { useFileMemoryStore } from '../store/fileMemoryStore';
import { filesystemService } from '../services/filesystemService';
import type { FileMemoryEntry, MemoryType } from '../../shared/memoryTypes';

export const fileMemoryController = {
  async load(): Promise<void> {
    const store = useFileMemoryStore.getState();
    store.setLoading(true);
    const res = await filesystemService.memoryList();
    if (res.ok && res.data) {
      store.setEntries(res.data);
    } else {
      store.fail(res.error ?? 'Could not load file memory.');
    }
    store.setLoading(false);
  },

  async add(input: { type: MemoryType; label: string; path?: string | null; note?: string }): Promise<FileMemoryEntry | null> {
    const res = await filesystemService.memoryAdd({ ...input, type: input.type });
    if (res.ok && res.data) {
      await this.load();
      return res.data;
    }
    useFileMemoryStore.getState().fail(res.error ?? 'Could not save memory entry.');
    return null;
  },

  async update(id: string, patch: { label?: string; path?: string | null; note?: string; disabled?: boolean }): Promise<void> {
    const res = await filesystemService.memoryUpdate(id, patch);
    if (!res.ok) {
      useFileMemoryStore.getState().fail(res.error ?? 'Could not update memory entry.');
    }
    await this.load();
  },

  async remove(id: string): Promise<void> {
    await filesystemService.memoryRemove(id);
    await this.load();
  },

  async clear(): Promise<void> {
    await filesystemService.memoryClear();
    await this.load();
  },

  /** Re-check every remembered path against the real filesystem (stale → marked). */
  async verify(): Promise<void> {
    const store = useFileMemoryStore.getState();
    store.setLoading(true);
    const res = await filesystemService.memoryVerify();
    if (res.ok && res.data) {
      store.setEntries(res.data);
    } else {
      store.fail(res.error ?? 'Could not verify file memory.');
    }
    store.setLoading(false);
  }
};
