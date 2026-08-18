import { create } from 'zustand';

export type RouteId =
  | 'dashboard'
  | 'explorer'
  | 'thispc'
  | 'recyclebin'
  | 'favorites'
  | 'analytics'
  | 'cleanup'
  | 'search'
  | 'memory'
  | 'automation'
  | 'storage'
  | 'vault'
  | 'settings';

interface NavigationState {
  route: RouteId;
  setRoute(route: RouteId): void;
}

export const useNavigationStore = create<NavigationState>()((set) => ({
  route: 'explorer',
  setRoute: (route) => set({ route })
}));
