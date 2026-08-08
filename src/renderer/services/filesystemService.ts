import { getBridge } from '../bridge/filesystemBridge';
import type { FileEntry, OperationResult } from '../../shared/types';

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
  }
};
