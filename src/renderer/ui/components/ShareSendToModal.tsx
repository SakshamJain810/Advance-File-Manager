import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useShareSendToStore } from '../../store/shareSendToStore';
import { shareSendToController, destinationCompatible } from '../../controllers/shareSendToController';
import type { ShareDestination, ShareGroupKey } from '../../../shared/shareTypes';
import { semClass } from './tokens';
import { CloseIcon, RefreshIcon, SearchIcon, FolderIcon, FileGenericIcon, DriveIcon, AlertIcon } from './icons';

// ---------------------------------------------------------------------------
// Unified Share / Send To panel — ONE picker for real Windows destinations,
// registered share targets, real user folders and the native share sheet.
// Only real, discovered destinations are ever rendered.
// ---------------------------------------------------------------------------

interface GroupSpec {
  key: ShareGroupKey;
  header: string;
  items: ShareDestination[];
}

function groupKey(dest: ShareDestination): ShareGroupKey {
  if (dest.category === 'share_sheet') return 'share_sheet';
  if (dest.category === 'application') return 'applications';
  return 'windows';
}

function iconFor(dest: ShareDestination): React.JSX.Element {
  if (dest.source === 'drive') return <DriveIcon size={15} />;
  if (dest.type === 'folder_destination') return <FolderIcon size={15} />;
  if (dest.type === 'native_share_sheet') return <FileGenericIcon size={15} />;
  return <FileGenericIcon size={15} />;
}

export function ShareSendToModal(): React.JSX.Element | null {
  const isOpen = useShareSendToStore((s) => s.isOpen);
  const selectionPaths = useShareSendToStore((s) => s.selectionPaths);
  const selectionKinds = useShareSendToStore((s) => s.selectionKinds);
  const destinations = useShareSendToStore((s) => s.destinations);
  const loading = useShareSendToStore((s) => s.loading);
  const error = useShareSendToStore((s) => s.error);
  const warnings = useShareSendToStore((s) => s.warnings);
  const searchQuery = useShareSendToStore((s) => s.searchQuery);
  const executingId = useShareSendToStore((s) => s.executingId);
  const history = useShareSendToStore((s) => s.history);

  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);

  const close = useCallback(() => shareSendToController.close(), []);

  const groups = useMemo<GroupSpec[]>(() => {
    const q = searchQuery.trim().toLowerCase();
    const visible = destinations.filter(
      (d) => !q || d.displayName.toLowerCase().includes(q) || (d.hint ?? '').toLowerCase().includes(q)
    );
    const out: GroupSpec[] = [];
    const recent: ShareDestination[] = [];
    const windows: ShareDestination[] = [];
    const applications: ShareDestination[] = [];
    const sheet: ShareDestination[] = [];
    for (const d of visible) {
      const g = groupKey(d);
      if (g === 'share_sheet') sheet.push(d);
      else if (g === 'applications') applications.push(d);
      else windows.push(d);
    }
    // RECENT uses REAL usage history only (never fabricated).
    if (!q) {
      const used = visible
        .filter((d) => history[d.id])
        .sort((a, b) => (history[b.id]?.lastUsed ?? 0) - (history[a.id]?.lastUsed ?? 0));
      recent.push(...used);
    }
    if (recent.length > 0) out.push({ key: 'recent', header: 'RECENT', items: recent });
    if (windows.length > 0) out.push({ key: 'windows', header: 'WINDOWS DESTINATIONS', items: windows });
    if (applications.length > 0) out.push({ key: 'applications', header: 'SHARE TARGETS / APPLICATIONS', items: applications });
    if (sheet.length > 0) out.push({ key: 'share_sheet', header: 'WINDOWS SHARE SHEET', items: sheet });
    return out;
  }, [destinations, searchQuery, history]);

  // Flatten rows for keyboard navigation (enabled only).
  const rows = useMemo(
    () =>
      groups.flatMap((g) =>
        g.items.map((d) => ({
          dest: d,
          enabled: destinationCompatible(d, selectionKinds) && executingId === null
        }))
      ),
    [groups, selectionKinds, executingId]
  );

  // Initial focus: search box; Enter in the search box activates the first row.
  useEffect(() => {
    searchRef.current?.focus();
  }, [isOpen]);

  const focusRow = useCallback((index: number) => {
    rowRefs.current[index]?.focus();
  }, []);

  const moveFocus = useCallback(
    (dir: 1 | -1) => {
      const current = document.activeElement;
      const enabledIndexes = rows.map((r, i) => (r.enabled ? i : -1)).filter((i) => i >= 0);
      if (enabledIndexes.length === 0) return;
      let idx = rows.findIndex((r, i) => rowRefs.current[i] === current && r.enabled);
      if (idx === -1) idx = dir === 1 ? -1 : enabledIndexes[enabledIndexes.length - 1];
      const pos = enabledIndexes.indexOf(idx);
      const nextPos = (pos + dir + enabledIndexes.length) % enabledIndexes.length;
      focusRow(enabledIndexes[nextPos]);
    },
    [rows, focusRow]
  );

  const jump = useCallback(
    (target: 'first' | 'last') => {
      const enabledIndexes = rows.map((r, i) => (r.enabled ? i : -1)).filter((i) => i >= 0);
      if (enabledIndexes.length === 0) return;
      focusRow(target === 'first' ? enabledIndexes[0] : enabledIndexes[enabledIndexes.length - 1]);
    },
    [rows, focusRow]
  );

  const activateFocused = useCallback(() => {
    const current = document.activeElement;
    const i = rows.findIndex((r, idx) => rowRefs.current[idx] === current && r.enabled);
    if (i >= 0) void shareSendToController.execute(rows[i].dest);
  }, [rows]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        close();
        break;
      case 'ArrowDown':
        e.preventDefault();
        if (document.activeElement === searchRef.current) {
          jump('first');
        } else {
          moveFocus(1);
        }
        break;
      case 'ArrowUp':
        e.preventDefault();
        moveFocus(-1);
        break;
      case 'Home':
        e.preventDefault();
        jump('first');
        break;
      case 'End':
        e.preventDefault();
        jump('last');
        break;
      case 'Enter':
        e.preventDefault();
        if (document.activeElement === searchRef.current) {
          jump('first');
        } else {
          activateFocused();
        }
        break;
      default:
        break;
    }
  };

  const selectionCount = selectionPaths.length;
  const hasFolders = selectionKinds.includes('directory');

  if (!isOpen) return null;

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="props-modal sendto-modal" onKeyDown={onKeyDown}>
        <div className="props-head">
          <span className={`props-title ${semClass('ai')}`}>SHARE / SEND TO</span>
          <button className="icon-btn" title="Close (Esc)" onClick={close}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="props-body">
          <div className="muted small sendto-file">
            {selectionCount} item{selectionCount === 1 ? '' : 's'} selected
            {hasFolders ? ' · includes folders' : ''}
          </div>
          {selectionPaths.length <= 3 && selectionPaths.length > 0 && (
            <div className="share-selection-names muted small">
              {selectionPaths.map((p) => p.split(/[\\/]/).pop()).join(', ')}
            </div>
          )}

          {/* Search */}
          <div className="share-search-row">
            <SearchIcon size={13} />
            <input
              ref={searchRef}
              className="toolbar-input share-search"
              placeholder="Search destinations…"
              value={searchQuery}
              onChange={(e) => useShareSendToStore.getState().setSearchQuery(e.target.value)}
              aria-label="Search destinations"
            />
            <button className="icon-btn" title="Refresh discovery" onClick={() => void shareSendToController.discover(true)}>
              <RefreshIcon size={13} />
            </button>
          </div>

          {warnings.length > 0 && <div className="muted small share-warnings">{warnings[0]}</div>}
          {error && (
            <div className="error-banner">
              <AlertIcon size={13} /> {error}
            </div>
          )}
          {loading && <div className="muted small">Discovering real Windows destinations…</div>}

          {!loading && !error && destinations.length === 0 && (
            <div className="muted small">No destinations are available on this system.</div>
          )}

          {!loading && destinations.length > 0 && groups.length === 0 && (
            <div className="muted small">No destinations match “{searchQuery}”.</div>
          )}

          {!loading && (
            <div ref={listRef} className="sendto-list share-list">
              {groups.map((g) => (
                <div key={g.key} className="share-group">
                  <div className="share-group-head">{g.header}</div>
                  {g.items.map((d) => {
                    const enabled = destinationCompatible(d, selectionKinds) && executingId === null;
                    const reason = !destinationCompatible(d, selectionKinds)
                      ? `${selectionCount} selected item(s) cannot be sent to ${d.displayName}.`
                      : undefined;
                    return (
                      <div
                        key={d.id}
                        ref={(el) => { rowRefs.current[rows.findIndex((r) => r.dest.id === d.id)] = el; }}
                        role="option"
                        aria-selected={false}
                        tabIndex={enabled ? -1 : undefined}
                        className={`share-row${enabled ? '' : ' disabled'}`}
                        title={reason ?? d.hint ?? d.displayName}
                        onClick={() => {
                          if (enabled) void shareSendToController.execute(d);
                        }}
                      >
                        <span className="share-row-icon">{iconFor(d)}</span>
                        <span className="share-row-main">
                          <span className="share-row-name">{d.displayName}</span>
                          {d.hint && <span className="share-row-hint">{d.hint}</span>}
                        </span>
                        {executingId === d.id && <span className="muted small">Sending…</span>}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="props-actions">
          <span className="muted small">
            Real destinations from this PC · {destinations.length} found
          </span>
          <button className="btn primary" onClick={close}>Close</button>
        </div>
      </div>
    </div>
  );
}
