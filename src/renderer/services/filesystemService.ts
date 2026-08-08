import { getBridge } from '../bridge/filesystemBridge';
import type {
  AnalyticsResult,
  AppSettings,
  CleanupResult,
  FileEntry,
  OperationResult,
  PreviewData,
  SearchOptions,
  SearchResult
} from '../../shared/types';

export const filesystemService = {
  listDirectory(dir: string): Promise<OperationResult<FileEntry[]>> {
    return getBridge().listDirectory(dir);
  },
  getHomeDirectory(): Promise<OperationResult<string>> {
    return getBridge().getHomeDirectory();
  },
  renameEntry(p: string, newName: string): Promise<OperationResult<string>> {
    return getBridge().renameEntry(p, newName);
  },
  copyEntries(sources: string[], destDir: string) {
    return getBridge().copyEntries(sources, destDir);
  },
  moveEntries(sources: string[], destDir: string) {
    return getBridge().moveEntries(sources, destDir);
  },
  deleteEntries(paths: string[]) {
    return getBridge().deleteEntries(paths);
  },
  duplicateEntries(paths: string[]) {
    return getBridge().duplicateEntries(paths);
  },
  listDrives(): Promise<OperationResult<string[]>> {
    return getBridge().listDrives();
  },
  startFileDrag(paths: string[]): void {
    getBridge().startFileDrag(paths);
  },
  readPreview(p: string): Promise<OperationResult<PreviewData>> {
    return getBridge().readPreview(p);
  },
  search(options: SearchOptions): Promise<OperationResult<SearchResult>> {
    return getBridge().search(options);
  },
  analyzeDirectory(dir: string): Promise<OperationResult<AnalyticsResult>> {
    return getBridge().analyzeDirectory(dir);
  },
  findCleanupCandidates(dir: string): Promise<OperationResult<CleanupResult>> {
    return getBridge().findCleanupCandidates(dir);
  },
  loadFavorites(): Promise<OperationResult<string[]>> {
    return getBridge().loadFavorites();
  },
  saveFavorites(favorites: string[]): Promise<OperationResult> {
    return getBridge().saveFavorites(favorites);
  },
  loadSettings(): Promise<OperationResult<AppSettings>> {
    return getBridge().loadSettings();
  },
  saveSettings(settings: AppSettings): Promise<OperationResult> {
    return getBridge().saveSettings(settings);
  },
  watchDirectory(dir: string): Promise<OperationResult> {
    return getBridge().watchDirectory(dir);
  },
  unwatchDirectory(dir: string): Promise<OperationResult> {
    return getBridge().unwatchDirectory(dir);
  },
  onDirectoryChanged(cb: (payload: { path: string }) => void): () => void {
    return getBridge().onDirectoryChanged(cb);
  }
};
