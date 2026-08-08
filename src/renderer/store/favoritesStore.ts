import { create } from 'zustand';

interface FavoritesState {
  favorites: string[];
  loaded: boolean;
  error: string | null;

  setFavorites(favorites: string[]): void;
  addFavorite(path: string): void;
  removeFavorite(path: string): void;
  setError(error: string | null): void;
}

export const useFavoritesStore = create<FavoritesState>()((set, get) => ({
  favorites: [],
  loaded: false,
  error: null,

  setFavorites: (favorites) => set({ favorites, loaded: true, error: null }),

  addFavorite: (path) => {
    const { favorites } = get();
    if (favorites.includes(path)) return;
    set({ favorites: [...favorites, path] });
  },

  removeFavorite: (path) => {
    set({ favorites: get().favorites.filter((p) => p !== path) });
  },

  setError: (error) => set({ error })
}));
