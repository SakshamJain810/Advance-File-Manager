import { usePreviewStore } from '../store/previewStore';
import { filesystemService } from '../services/filesystemService';
import { useExplorerStore } from '../store/explorerStore';
import { useSettingsStore } from '../store/settingsStore';

export const previewController = {
  async loadForSelection(): Promise<void> {
    const settings = useSettingsStore.getState().settings;
    if (settings && !settings.showPreviewPanel) {
      usePreviewStore.getState().clear();
      return;
    }
    const s = useExplorerStore.getState();
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (!tab || tab.selectedPaths.length !== 1) {
      usePreviewStore.getState().clear();
      return;
    }
    const path = tab.selectedPaths[0];
    const id = usePreviewStore.getState().beginRequest();
    const res = await filesystemService.readPreview(path);
    if (!res.ok || !res.data) {
      usePreviewStore.getState().fail(id, res.error ?? 'Preview failed.');
      return;
    }
    usePreviewStore.getState().complete(id, res.data);
  },

  clear(): void {
    usePreviewStore.getState().clear();
  }
};
