import type { FileEntry } from '../../../shared/types';
import { semClass } from './tokens';
import { FileEntryIcon } from './icons';
import { formatBytesShort } from './StorageBar';

function fileTypeLabel(entry: FileEntry): string {
  if (entry.kind === 'directory') return 'Folder';
  const dot = entry.name.lastIndexOf('.');
  const ext = dot > 0 ? entry.name.slice(dot + 1).toLowerCase() : '';
  return ext ? `${ext.toUpperCase()} file` : 'File';
}

/**
 * Compact contextual metadata strip shown when items are selected. Replaces the
 * permanent File Intelligence column with a slim, non-intrusive bar — useful
 * info (name, type, size, modified, path) without a third sidebar.
 */
export function SelectionSummary({
  selectedPaths,
  entries
}: {
  selectedPaths: string[];
  entries: FileEntry[];
}): React.JSX.Element | null {
  if (selectedPaths.length === 0) return null;
  const entry = entries.find((e) => e.path === selectedPaths[0]);

  if (selectedPaths.length > 1) {
    const total = entries.filter((e) => selectedPaths.includes(e.path)).reduce((a, e) => a + (e.kind === 'file' ? e.size : 0), 0);
    return (
      <div className="selection-summary" aria-live="polite">
        <span className={`selection-summary-count ${semClass('selected')}`}>{selectedPaths.length} items selected</span>
        {total > 0 && <span className="muted small">{formatBytesShort(total)}</span>}
        <span className="muted small">Press Ctrl+C to copy · Del to delete</span>
      </div>
    );
  }

  if (!entry) return null;

  return (
    <div className="selection-summary" aria-live="polite" title={entry.path}>
      <span className={`selection-summary-icon ${semClass(entry.kind === 'directory' ? 'folder' : 'file')}`}>
        <FileEntryIcon entry={entry} size={15} />
      </span>
      <span className="selection-summary-name">{entry.name}</span>
      <span className="selection-summary-type">{fileTypeLabel(entry)}</span>
      {entry.kind === 'file' && <span className="selection-summary-size">{formatBytesShort(entry.size)}</span>}
      <span className="selection-summary-date">{new Date(entry.modified).toLocaleString()}</span>
      <span className="selection-summary-path muted small">{entry.path}</span>
    </div>
  );
}
