import { useContentSearchStore } from '../store/contentSearchStore';
import { useExplorerStore } from '../store/explorerStore';
import { filesystemService } from '../services/filesystemService';

export const contentSearchController = {
  async refreshStats(): Promise<void> {
    const res = await filesystemService.contentIndexStatus();
    if (res.ok && res.data) useContentSearchStore.getState().setIndexStats(res.data);
  },

  /** Default scope: the current Explorer folder (falls back to home). */
  async defaultRoot(): Promise<string> {
    const tab = useExplorerStore.getState().tabs.find((t) => t.id === useExplorerStore.getState().activeTabId);
    if (tab?.currentDir) return tab.currentDir;
    const home = await filesystemService.getHomeDirectory();
    return home.ok && home.data ? home.data : '';
  },

  async runSearch(): Promise<void> {
    const store = useContentSearchStore.getState();
    const query = store.query.trim();
    if (!query) {
      store.fail('', 'Enter a phrase to search for inside file contents.');
      return;
    }
    let root = store.rootDir.trim();
    if (!root) root = await this.defaultRoot();
    if (!root) {
      store.fail('', 'Could not determine a folder to search.');
      return;
    }
    if (!store.rootDir.trim()) store.setRootDir(root);
    const id = store.begin();
    store.setBuilding(true);
    // Incremental local index build for the scope (read-only; never uploads).
    const built = await filesystemService.contentIndexRebuild(root);
    store.setBuilding(false);
    if (!built.ok || !built.data) {
      store.fail(id, built.error ?? 'Could not build the content index.');
      return;
    }
    store.setIndexStats(built.data);
    const res = await filesystemService.contentSearch(query);
    if (!res.ok || !res.data) {
      store.fail(id, res.error ?? 'Content search failed.');
      return;
    }
    store.complete(id, res.data.matches, res.data.totalFound, res.data.truncated);
  },

  async clearIndex(): Promise<void> {
    await filesystemService.contentIndexClear();
    useContentSearchStore.getState().setIndexStats(null);
    useContentSearchStore.getState().reset();
  }
};
