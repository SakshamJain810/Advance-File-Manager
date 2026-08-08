import { useExplorerStore } from '../store/explorerStore';
import { useFavoritesStore } from '../store/favoritesStore';
import { favoritesController } from '../controllers/favoritesController';

export function DashboardView(): React.JSX.Element {
  const tabs = useExplorerStore((s) => s.tabs);
  const favorites = useFavoritesStore((s) => s.favorites);
  const clipboardPaths = useExplorerStore((s) => s.clipboardPaths);

  return (
    <div className="panel">
      <div className="panel-header">Dashboard</div>
      <div className="panel-body">
        <div className="stats">
          <div className="stat">
            <div className="stat-value">{tabs.length}</div>
            <div className="stat-label">Open tabs</div>
          </div>
          <div className="stat">
            <div className="stat-value">{favorites.length}</div>
            <div className="stat-label">Favorites</div>
          </div>
          <div className="stat">
            <div className="stat-value">{clipboardPaths.length}</div>
            <div className="stat-label">In clipboard</div>
          </div>
        </div>
        <h4>Favorites</h4>
        {favorites.length === 0 && <div className="empty-hint">No favorites yet.</div>}
        <div className="fav-list">
          {favorites.map((f) => (
            <div key={f} className="fav-row">
              <span className="fav-path" title={f}>{f}</span>
              <span className="fav-actions">
                <button onClick={() => void favoritesController.open(f)}>Open</button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
