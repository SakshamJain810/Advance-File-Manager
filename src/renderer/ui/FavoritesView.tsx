import { useEffect } from 'react';
import { useFavoritesStore } from '../store/favoritesStore';
import { favoritesController } from '../controllers/favoritesController';

export function FavoritesView(): React.JSX.Element {
  const favorites = useFavoritesStore((s) => s.favorites);
  const loaded = useFavoritesStore((s) => s.loaded);

  useEffect(() => {
    void favoritesController.load();
  }, []);

  return (
    <div className="panel">
      <div className="panel-header">Favorites</div>
      <div className="panel-body">
        {!loaded && <div className="empty-hint">Loading…</div>}
        {loaded && favorites.length === 0 && (
          <div className="empty-hint">
            No favorites yet. In the Explorer, click the ☆ button to add the current folder.
          </div>
        )}
        <div className="fav-list">
          {favorites.map((f) => (
            <div key={f} className="fav-row">
              <span className="fav-path" title={f}>{f}</span>
              <span className="fav-actions">
                <button onClick={() => void favoritesController.open(f)}>Open</button>
                <button className="danger" onClick={() => void favoritesController.remove(f)}>Remove</button>
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
