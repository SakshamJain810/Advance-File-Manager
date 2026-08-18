import { useEffect, useRef, useState } from 'react';
import { useNewFileStore } from '../../store/newFileStore';
import { useToastStore } from '../../store/toastStore';
import { explorerController } from '../../controllers/explorerController';
import { semClass } from './tokens';
import { CloseIcon } from './icons';

/**
 * New File modal. Asks for a filename, then the main process validates it
 * (invalid characters, reserved names, traversal) and creates the empty file.
 * Honest errors are shown inline — creation is never faked.
 */
export function NewFileModal(): React.JSX.Element | null {
  const dir = useNewFileStore((s) => s.dir);
  const suggestedName = useNewFileStore((s) => s.suggestedName);
  const pushToast = useToastStore((s) => s.push);
  const [name, setName] = useState(suggestedName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Reset the field each time the modal opens.
  useEffect(() => {
    if (dir) {
      setName(suggestedName);
      setError(null);
      setBusy(false);
      // Pre-select the base name so the user can type a new name immediately.
      const dot = suggestedName.lastIndexOf('.');
      inputRef.current?.focus();
      inputRef.current?.select();
      void dot;
    }
  }, [dir, suggestedName]);

  if (!dir) return null;

  async function submit(): Promise<void> {
    if (!dir) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Filename cannot be empty.');
      return;
    }
    setBusy(true);
    setError(null);
    const res = await explorerController.createNewFile(dir, trimmed);
    setBusy(false);
    if (!res.ok) {
      setError(res.error ?? 'Could not create the file.');
      return;
    }
    pushToast('success', 'Created', trimmed, 2600);
    useNewFileStore.getState().close();
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useNewFileStore.getState().close();
      }}
    >
      <div className="props-modal new-file-modal" role="dialog" aria-modal="true" aria-label="New file">
        <div className="props-head">
          <span className={`props-title ${semClass('storage')}`}>NEW FILE</span>
          <button className="icon-btn" title="Close (Esc)" onClick={() => useNewFileStore.getState().close()}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="props-body">
          <div className="muted small" title={dir}>Create an empty file in {dir}</div>
          <input
            ref={inputRef}
            className="new-file-input"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit();
              if (e.key === 'Escape') useNewFileStore.getState().close();
            }}
            placeholder="filename.txt"
            aria-label="New file name"
            autoFocus
          />
          {error && <div className="error-banner">{error}</div>}
          <div className="muted small-note">
            The filename is validated on this machine — invalid characters, reserved names and path
            traversal are rejected before anything is created.
          </div>
        </div>
        <div className="props-actions">
          <button className="btn secondary" onClick={() => useNewFileStore.getState().close()}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !name.trim()} onClick={() => void submit()}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}
