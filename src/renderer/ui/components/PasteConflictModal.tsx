import { usePasteConflictStore } from '../../store/pasteConflictStore';
import { explorerController } from '../../controllers/explorerController';
import type { ConflictStrategy } from '../../../shared/types';
import { semClass } from './tokens';
import { FileGenericIcon } from './icons';

const STRATEGIES: { key: ConflictStrategy; label: string; hint: string; danger?: boolean }[] = [
  { key: 'keep-both', label: 'Keep Both', hint: 'Copy with a new name ("file - copy")' },
  { key: 'replace', label: 'Replace', hint: 'Overwrite the existing item', danger: true },
  { key: 'skip', label: 'Skip', hint: 'Leave the existing item untouched' },
  { key: 'cancel', label: 'Cancel', hint: 'Do nothing' }
];

/**
 * Paste conflict resolution. Fired only when real destination conflicts were
 * detected (a main-process pre-flight). Replace is the only destructive choice
 * and is clearly marked — nothing is ever overwritten silently.
 */
export function PasteConflictModal(): React.JSX.Element | null {
  const operation = usePasteConflictStore((s) => s.operation);
  const conflicts = usePasteConflictStore((s) => s.conflicts);
  const noops = usePasteConflictStore((s) => s.noops);
  const destDir = usePasteConflictStore((s) => s.destDir);
  const strategy = usePasteConflictStore((s) => s.strategy);

  if (conflicts.length === 0) return null;

  const choose = (key: ConflictStrategy) => {
    usePasteConflictStore.getState().resolve(key);
    void explorerController.completePaste(key);
  };

  return (
    <div className="modal-overlay">
      <div className="props-modal conflict-modal">
        <div className="props-head">
          <span className={`props-title ${semClass('warning')}`}>PASTE CONFLICT</span>
        </div>

        <div className="props-body">
          <div className="muted small">
            {operation === 'copy' ? 'Copying' : 'Moving'} {conflicts.length} item(s) that already exist in{' '}
            <span className="conflict-dest" title={destDir}>{destDir}</span>.
          </div>
          {noops.length > 0 && (
            <div className="conflict-noops small">
              {noops.length} item(s) are already in the destination and will be skipped.
            </div>
          )}

          <div className="conflict-list">
            {conflicts.map((c) => (
              <div key={c.source} className="conflict-item" title={c.source}>
                <span className="conflict-icon"><FileGenericIcon size={14} /></span>
                <span className="conflict-name">{c.name}</span>
              </div>
            ))}
          </div>

          <div className="conflict-strategies">
            {STRATEGIES.map((s) => (
              <button
                key={s.key}
                className={`btn ${s.danger ? 'danger' : 'secondary'} conflict-strategy`}
                onClick={() => choose(s.key)}
              >
                <span className="conflict-strategy-label">{s.label}</span>
                <span className="conflict-strategy-hint">{s.hint}</span>
              </button>
            ))}
          </div>
        </div>
        {strategy && <div className="props-actions muted small">Applying “{strategy}”…</div>}
      </div>
    </div>
  );
}
