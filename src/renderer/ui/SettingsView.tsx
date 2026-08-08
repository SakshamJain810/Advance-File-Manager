import { useEffect } from 'react';
import { useSettingsStore } from '../store/settingsStore';
import { settingsController } from '../controllers/settingsController';

export function SettingsView(): React.JSX.Element {
  const settings = useSettingsStore((s) => s.settings);
  const loaded = useSettingsStore((s) => s.loaded);
  const error = useSettingsStore((s) => s.error);

  useEffect(() => {
    if (!loaded) void settingsController.load();
  }, [loaded]);

  if (!settings) {
    return (
      <div className="panel">
        <div className="panel-header">Settings</div>
        <div className="panel-body">
          <div className="empty-hint">Loading…</div>
        </div>
      </div>
    );
  }

  return (
    <div className="panel">
      <div className="panel-header">Settings</div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        <div className="form-row">
          <label className="form-label">
            <input
              type="checkbox"
              checked={settings.showPreviewPanel}
              onChange={(e) => void settingsController.patch({ showPreviewPanel: e.target.checked })}
            />
            Show preview panel
          </label>
        </div>
        <div className="form-row">
          <label className="form-label">Startup location</label>
          <select
            value={settings.startupLocation}
            onChange={(e) =>
              void settingsController.patch({ startupLocation: e.target.value as 'home' | 'last' })
            }
          >
            <option value="home">Home directory</option>
            <option value="last">Last opened folder</option>
          </select>
        </div>
        <div className="form-row">
          <label className="form-label">
            <input
              type="checkbox"
              checked={settings.confirmDelete}
              onChange={(e) => void settingsController.patch({ confirmDelete: e.target.checked })}
            />
            Ask for confirmation before deleting
          </label>
        </div>
        <div className="muted small-note">Settings are saved automatically.</div>
      </div>
    </div>
  );
}
