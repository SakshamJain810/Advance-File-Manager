import { useCallback, useEffect, useState } from 'react';
import { filesystemService } from '../services/filesystemService';
import { useToastStore } from '../store/toastStore';
import { formatBytesShort } from './components/StorageBar';
import { EmptyState } from './components/EmptyState';
import { RefreshIcon, TrashIcon, FolderIcon, FileGenericIcon } from './components/icons';
import type { RecycleBinItem } from '../../shared/types';

/**
 * Real Windows Recycle Bin view. Every item comes from the OS; Restore and
 * Empty use real APIs. When Windows cannot provide the list, an honest error
 * is shown — nothing is fabricated.
 */
export function RecycleBinView(): React.JSX.Element {
  const [items, setItems] = useState<RecycleBinItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  // Multi-select: item keys are `${name}\u0000${originalPath}` so two entries
  // sharing a name but from different original folders stay distinct.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const pushToast = useToastStore((s) => s.push);

  const keyOf = (item: RecycleBinItem): string => `${item.name}\u0000${item.originalPath ?? ''}`;

  const toggle = (item: RecycleBinItem) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const k = keyOf(item);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  };

  const toggleAll = () => {
    setSelected((prev) => {
      if (prev.size > 0) return new Set();
      const all = (items ?? []).map((i) => keyOf(i));
      return new Set(all);
    });
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await filesystemService.listRecycleBin();
    if (!res.ok) {
      setError(res.error ?? 'Could not read the Recycle Bin.');
      setItems(null);
    } else {
      setItems(res.data ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const restore = async (item: RecycleBinItem) => {
    setBusy(true);
    const res = await filesystemService.restoreRecycleBin(item.name, item.originalPath);
    if (!res.ok) {
      pushToast('error', 'Restore failed', res.error ?? 'Could not restore the item.', 5000);
    } else {
      pushToast('success', 'Restored', item.originalPath || item.name, 4000);
    }
    setBusy(false);
    void load();
  };

  const empty = async () => {
    if (items === null) return;
    if (!window.confirm(`Empty the Recycle Bin? ${items.length} item(s) will be permanently deleted.`)) return;
    setBusy(true);
    const res = await filesystemService.emptyRecycleBin();
    if (!res.ok) {
      pushToast('error', 'Empty failed', res.error ?? 'Could not empty the Recycle Bin.', 5000);
    } else {
      pushToast('success', 'Recycle Bin emptied', undefined, 4000);
    }
    setBusy(false);
    void load();
  };

  /** Restore every selected item to its real original location (sequential). */
  const restoreSelected = async () => {
    if (items === null || selected.size === 0) return;
    const targets = items.filter((i) => selected.has(keyOf(i)));
    setBusy(true);
    let restored = 0;
    let failed = 0;
    let firstError: string | null = null;
    for (const item of targets) {
      const res = await filesystemService.restoreRecycleBin(item.name, item.originalPath);
      if (res.ok) {
        restored += 1;
      } else {
        failed += 1;
        firstError = firstError ?? (res.error ?? 'restore failed');
      }
    }
    if (failed > 0) {
      pushToast('error', 'Partial restore', `${restored} restored, ${failed} failed — ${firstError}`, 6000);
    } else {
      pushToast('success', 'Restored', `${restored} item(s) returned to their original location(s).`, 4000);
    }
    setBusy(false);
    setSelected(new Set());
    void load();
  };

  const totalSize = (items ?? []).reduce((a, i) => a + (i.size || 0), 0);

  return (
    <div className="panel thispc-panel">
      <div className="panel-header">
        <span>Recycle Bin</span>
        <div className="panel-header-actions">
          <button className="btn secondary small" disabled={busy || selected.size === 0} onClick={() => void restoreSelected()}>
            Restore selected ({selected.size})
          </button>
          <button className="btn secondary small" disabled={busy || (items?.length ?? 0) === 0} onClick={() => void empty()}>
            Empty
          </button>
          <button className="icon-btn" title="Refresh" disabled={busy} onClick={() => void load()}>
            <RefreshIcon size={14} />
          </button>
        </div>
      </div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {loading && <EmptyState icon={<TrashIcon size={26} />} title="Reading the Recycle Bin…" />}
        {!loading && !error && items !== null && items.length === 0 && (
          <EmptyState icon={<TrashIcon size={26} />} title="Recycle Bin is empty" hint="Deleted items appear here." />
        )}
        {!loading && !error && items !== null && items.length > 0 && (
          <>
            <div className="muted small">
              {items.length} item(s) · {formatBytesShort(totalSize)} — restored items return to their original location.
            </div>
            <div className="result-list">
              <div className="result-row result-row-select-all">
                <label className="select-row">
                  <input
                    type="checkbox"
                    checked={selected.size === items.length && items.length > 0}
                    onChange={toggleAll}
                  />
                  <span className="muted small">{selected.size === items.length ? 'Clear selection' : 'Select all'}</span>
                </label>
              </div>
              {items.map((item) => {
                const key = keyOf(item);
                const isChecked = selected.has(key);
                return (
                  <div key={key} className={`result-row${isChecked ? ' selected' : ''}`}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggle(item)}
                      disabled={busy}
                    />
                    <span className="entry-icon">{item.isFolder ? <FolderIcon size={15} /> : <FileGenericIcon size={15} />}</span>
                    <span className="result-name" title={item.name}>{item.name}</span>
                    <span className="muted small">{item.isFolder ? 'Folder' : formatBytesShort(item.size)}</span>
                    <span className="muted small" title={item.originalPath}>
                      {item.originalPath || 'Original location unknown'}
                    </span>
                    <span className="muted small" title="Deleted">
                      {item.dateDeleted ? new Date(item.dateDeleted).toLocaleDateString() : ''}
                    </span>
                    <button className="btn secondary small" disabled={busy} onClick={() => void restore(item)}>
                      Restore
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
