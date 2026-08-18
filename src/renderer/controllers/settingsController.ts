import { useSettingsStore, DEFAULT_SETTINGS } from '../store/settingsStore';
import { useViewStore } from '../store/viewStore';
import { filesystemService } from '../services/filesystemService';
import { eventBus } from '../core/eventBus';
import type { AppSettings } from '../../shared/types';

export const settingsController = {
  async load(): Promise<void> {
    const res = await filesystemService.loadSettings();
    if (res.ok && res.data) {
      useSettingsStore.getState().set(res.data);
    } else {
      useSettingsStore.getState().set(DEFAULT_SETTINGS);
      eventBus.emit('OperationFailed', { operation: 'LoadSettings', error: res.error ?? 'Load failed.' });
    }
  },

  async patch(partial: Partial<AppSettings>): Promise<void> {
    const store = useSettingsStore.getState();
    store.patch(partial);
    // Keep the display-level extension preference in sync with the toolbar.
    if (partial.showFileExtensions !== undefined) {
      useViewStore.getState().setShowExtensions(partial.showFileExtensions);
    }
    const updated = useSettingsStore.getState().settings;
    if (!updated) return;
    const res = await filesystemService.saveSettings(updated);
    if (!res.ok) {
      useSettingsStore.getState().setError(res.error ?? 'Save failed.');
      eventBus.emit('OperationFailed', { operation: 'SaveSettings', error: res.error ?? 'Save failed.' });
      return;
    }
    eventBus.emit('SettingsChanged', {});
  }
};
