import type { FilesystemBridge } from '../../shared/types';

declare global {
  interface Window {
    afmX: FilesystemBridge;
  }
}

export function getBridge(): FilesystemBridge {
  if (!window.afmX) {
    throw new Error('AFM-X bridge unavailable. Preload did not expose window.afmX.');
  }
  return window.afmX;
}
