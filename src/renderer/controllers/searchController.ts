import { useSearchStore } from '../store/searchStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import { explorerController } from './explorerController';

export const searchController = {
  async runSearch(): Promise<void> {
    const store = useSearchStore.getState();
    const query = store.query.trim();
    const ext = store.ext.trim();
    let rootDir = store.rootDir.trim();
    if (!rootDir) {
      const home = await filesystemService.getHomeDirectory();
      if (home.ok && home.data) {
        rootDir = home.data;
        useSearchStore.getState().setRootDir(rootDir);
      } else {
        useSearchStore.getState().fail(0, home.error ?? 'Could not determine home directory.');
        return;
      }
    }
    const id = useSearchStore.getState().beginRequest();
    eventBus.emit('SearchRequested', { rootDir });
    const res = await filesystemService.search({
      rootDir,
      query,
      ext,
      includeFiles: store.includeFiles,
      includeDirs: store.includeDirs,
      limit: 200
    });
    if (!res.ok || !res.data) {
      useSearchStore.getState().fail(id, res.error ?? 'Search failed.');
      return;
    }
    useSearchStore.getState().complete(id, res.data.matches, res.data.totalFound, res.data.truncated);
  },

  async openResult(path: string): Promise<void> {
    // Navigate explorer to the parent dir and select the item.
    const isDir = !/\.[A-Za-z0-9]{1,8}$/.test(path);
    if (isDir) {
      await explorerController.openDirectory(path);
    } else {
      const parent = path.replace(/[\\/][^\\/]*$/, '');
      await explorerController.openDirectory(parent);
      explorerController.selectSingle(path);
    }
  },

  async revealResult(path: string): Promise<void> {
    await this.openResult(path);
  }
};
