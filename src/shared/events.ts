import type { FileEntry } from './types';

export interface AfmEvents {
  ClipboardUpdated: { operation: 'copy' | 'cut' | null; paths: string[] };
  FileRenamed: { oldPath: string; newPath: string };
  FilesCopied: { paths: string[]; destinationDir: string };
  FilesMoved: { paths: string[]; destinationDir: string };
  FilesDeleted: { paths: string[] };
  FilesDuplicated: { paths: string[]; created: string[] };
  FilesPasted: { paths: string[]; destinationDir: string };
  DirectoryLoaded: { path: string; entries: FileEntry[] };
  OperationFailed: { operation: string; error: string };
  SelectionChanged: { paths: string[] };
  FolderOpened: { path: string };
  PreviewChanged: { path: string | null };
  SearchRequested: { rootDir: string };
  FavoritesChanged: { favorites: string[] };
  SettingsChanged: Record<string, never>;
  DirectoryChangedExternally: { path: string };
  /** Vault lock/unlock changed — refresh listings and locked badges. */
  VaultChanged: Record<string, never>;
}
