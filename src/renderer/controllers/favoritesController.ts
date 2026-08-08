import { useFavoritesStore } from '../store/favoritesStore';
import { useExplorerStore } from '../store/explorerStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import { explorerController } from './explorerController';

async function persistFavorites(): Promise<void> {
  const favorites = useFavoritesStore.getState().favorites;
  const res = await filesystemService.saveFavorites(favorites);
  if (!res.ok) {
    eventBus.emit('OperationFailed', { operation: 'SaveFavorites', error: res.error ?? 'Save failed.' });
  }
}

function emitChange(): void {
  eventBus.emit('FavoritesChanged', { favorites: useFavoritesStore.getState().favorites });
}

export const favoritesController = {
  async load(): Promise<void> {
    const res = await filesystemService.loadFavorites();
    if (res.ok && res.data) {
      useFavoritesStore.getState().setFavorites(res.data);
    } else {
      eventBus.emit('OperationFailed', { operation: 'LoadFavorites', error: res.error ?? 'Load failed.' });
    }
  },

  async addCurrentDir(): Promise<void> {
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab) return;
    useFavoritesStore.getState().addFavorite(tab.currentDir);
    await persistFavorites();
    emitChange();
  },

  async add(path: string): Promise<void> {
    useFavoritesStore.getState().addFavorite(path);
    await persistFavorites();
    emitChange();
  },

  async remove(path: string): Promise<void> {
    useFavoritesStore.getState().removeFavorite(path);
    await persistFavorites();
    emitChange();
  },

  async open(path: string): Promise<void> {
    const res = await filesystemService.listDirectory(path);
    if (!res.ok) {
      await this.remove(path);
      eventBus.emit('OperationFailed', {
        operation: 'OpenFavorite',
        error: res.error ?? `Folder not found: ${path}`
      });
      return;
    }
    await explorerController.openDirectory(path);
  }
};
