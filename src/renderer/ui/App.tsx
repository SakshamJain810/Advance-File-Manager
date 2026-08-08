import { useEffect } from 'react';
import { explorerController } from '../controllers/explorerController';
import { useExplorerStore } from '../store/explorerStore';
import { ExplorerView } from './ExplorerView';

export function App(): React.JSX.Element {
  const currentDir = useExplorerStore((s) => s.currentDir);
  const loading = useExplorerStore((s) => s.loading);
  const error = useExplorerStore((s) => s.error);
  const selectedCount = useExplorerStore((s) => s.selectedPaths.length);
  const clipboardCount = useExplorerStore((s) => s.clipboardPaths.length);

  useEffect(() => {
    void explorerController.initialize();
  }, []);

  return (
    <div className="app-shell">
      <div className="toolbar">
        <button onClick={() => void explorerController.goUp()} title="Up">
          ↑ Up
        </button>
        <button onClick={() => void explorerController.refresh()} disabled={loading}>
          ↻ Refresh
        </button>
        <span className="current-dir">{currentDir ?? ''}</span>
      </div>
      {error && <div className="error-banner">{error}</div>}
      <ExplorerView />
      <div className="status-bar">
        {selectedCount > 0 ? `${selectedCount} selected` : 'AFM-X'}
        {clipboardCount > 0 ? ` · ${clipboardCount} in clipboard` : ''}
      </div>
    </div>
  );
}
