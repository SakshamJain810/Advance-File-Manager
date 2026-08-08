export type EntryKind = 'file' | 'directory';

export interface FileEntry {
  name: string;
  path: string;
  kind: EntryKind;
  size: number;
  modified: number;
}

export type ClipboardOperation = 'copy' | 'cut';

export interface ClipboardState {
  operation: ClipboardOperation | null;
  paths: string[];
}

export interface OperationResult<T = void> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface PasteResult {
  pasted: string[];
}

export interface DuplicateResult {
  created: string[];
}

export interface FilesystemBridge {
  listDirectory(path: string): Promise<OperationResult<FileEntry[]>>;
  getHomeDirectory(): Promise<OperationResult<string>>;
  renameEntry(path: string, newName: string): Promise<OperationResult<string>>;
  copyEntries(sources: string[], destinationDir: string): Promise<OperationResult<PasteResult>>;
  moveEntries(sources: string[], destinationDir: string): Promise<OperationResult<PasteResult>>;
  deleteEntries(paths: string[]): Promise<OperationResult>;
  duplicateEntries(paths: string[]): Promise<OperationResult<DuplicateResult>>;
}
