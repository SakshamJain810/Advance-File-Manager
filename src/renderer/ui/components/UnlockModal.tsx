import { useEffect, useRef, useState } from 'react';
import { useVaultUiStore } from '../../store/vaultUiStore';
import { useVaultStore } from '../../store/vaultStore';
import { vaultController } from '../../controllers/vaultController';
import { useToastStore } from '../../store/toastStore';
import { semClass } from './tokens';
import { CloseIcon } from './icons';

/** Unlock — authenticate first, then restore the item(s). */
export function UnlockModal(): React.JSX.Element | null {
  const request = useVaultUiStore((s) => s.unlock);
  const busy = useVaultStore((s) => s.busy);
  const authenticated = useVaultStore((s) => s.status?.authenticated === true);
  const pushToast = useToastStore((s) => s.push);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (request) {
      setPassword('');
      setError(null);
      if (!authenticated) inputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  if (!request) return null;

  async function submit(): Promise<void> {
    const req = request;
    if (!req) return;
    setError(null);
    if (!authenticated && password.length === 0) {
      setError('Enter the vault password.');
      return;
    }
    const ok = await vaultController.unlock({ ids: req.ids, password: password || undefined });
    if (ok) {
      pushToast('success', 'Unlocked', `Restored ${request.label} to its original location.`, 3200);
      useVaultUiStore.getState().closeUnlock();
    } else {
      // Honest error surfaced from the vault (Incorrect password / partial failure).
      setError(useVaultStore.getState().error ?? 'Could not unlock.');
    }
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useVaultUiStore.getState().closeUnlock();
      }}
    >
      <div className="props-modal" role="dialog" aria-modal="true" aria-label="Unlock secure item">
        <div className={`props-head ${semClass('success')}`}>
          <span className="props-title">UNLOCK SECURE ITEM</span>
          <button className="icon-btn" title="Close (Esc)" onClick={() => useVaultUiStore.getState().closeUnlock()}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="props-body">
          <div className="confirmation-summary">Restore {request.label}</div>
          <div className="muted small">
            The encrypted copy is verified while restoring, then the vault entry is removed. Nothing
            is overwritten at the original location.
          </div>
          {!authenticated && (
            <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
              <span className="form-label" style={{ minWidth: 0 }}>Password</span>
              <input
                ref={inputRef}
                className="form-input"
                type="password"
                value={password}
                autoFocus
                placeholder="Vault password"
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                aria-label="Vault password"
              />
            </label>
          )}
          {error && <div className="error-banner">{error}</div>}
        </div>
        <div className="props-actions">
          <button className="btn secondary" onClick={() => useVaultUiStore.getState().closeUnlock()}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy} onClick={() => void submit()}>
            {busy ? 'Restoring…' : 'Unlock'}
          </button>
        </div>
      </div>
    </div>
  );
}
