import { useEffect, useRef, useState } from 'react';
import { useVaultUiStore } from '../../store/vaultUiStore';
import { useVaultStore } from '../../store/vaultStore';
import { vaultController } from '../../controllers/vaultController';
import { useToastStore } from '../../store/toastStore';
import { semClass } from './tokens';
import { CloseIcon } from './icons';

const MIN_PASSWORD = 8;

/** SECURE ITEM — lock files/folders into the encrypted vault. */
export function LockModal(): React.JSX.Element | null {
  const request = useVaultUiStore((s) => s.lock);
  const busy = useVaultStore((s) => s.busy);
  // Three vault states drive three distinct dialog flows:
  //   UNINITIALIZED           → create: Password + Confirm
  //   INITIALIZED, not authed → existing vault: single password field
  //   INITIALIZED, authed     → active session: no password needed
  const vaultInitialized = useVaultStore((s) => s.status?.initialized === true);
  const sessionAuthenticated = useVaultStore((s) => s.status?.authenticated === true);
  // While the real vault state is still loading, the correct flow is unknown —
  // never present a create-password form that could flip to "existing vault"
  // mid-interaction (that mismatch is exactly the bug being fixed).
  const stateKnown = useVaultStore((s) => s.loaded);
  const pushToast = useToastStore((s) => s.push);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [requireAuthAfterRestart, setRequireAuthAfterRestart] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (request) {
      setPassword('');
      setConfirm('');
      setRequireAuthAfterRestart(true);
      setError(null);
      inputRef.current?.focus();
      // Load the REAL vault state (initialized? authenticated?) before deciding
      // the flow — never assume first-use from a stale/null status.
      void vaultController.refresh();
    }
  }, [request]);

  if (!request) return null;
  const count = request.paths.length;
  const names = request.paths.map((p) => p.split(/[\\/]+/).pop() ?? p);
  const createFlow = !vaultInitialized;
  const existingFlow = vaultInitialized && !sessionAuthenticated;
  const sessionFlow = vaultInitialized && sessionAuthenticated;

  async function submit(): Promise<void> {
    const req = request;
    if (!req) return;
    setError(null);
    if (createFlow) {
      if (password.length < MIN_PASSWORD) {
        setError(`Password must be at least ${MIN_PASSWORD} characters.`);
        return;
      }
      if (password !== confirm) {
        setError('Passwords do not match.');
        return;
      }
    } else if (existingFlow && password.length === 0) {
      setError('Enter the vault password.');
      return;
    }
    const ok = await vaultController.lock({
      paths: req.paths,
      // Session flow locks with the in-memory master key — no password crosses IPC.
      password: sessionFlow ? undefined : password,
      requireAuthAfterRestart
    });
    if (ok) {
      pushToast('success', 'Locked', count === 1 ? `${names[0]} is now secured in the vault.` : `${count} items secured in the vault.`, 3200);
      useVaultUiStore.getState().closeLock();
    }
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useVaultUiStore.getState().closeLock();
      }}
    >
      <div className="props-modal" role="dialog" aria-modal="true" aria-label="Secure item">
        <div className={`props-head ${semClass('storage')}`}>
          <span className="props-title">SECURE ITEM</span>
          <button className="icon-btn" title="Close (Esc)" onClick={() => useVaultUiStore.getState().closeLock()}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="props-body">
          <div className="confirmation-summary">
            {count === 1 ? `Lock ${names[0]}` : `Secure ${count} items?`}
          </div>
          {count > 1 && (
            <div className="confirmation-paths">
              {names.slice(0, 6).join(' · ')}
              {names.length > 6 ? ` · +${names.length - 6} more` : ''}
            </div>
          )}
          <div className="muted small">
            Locked items are encrypted (AES-256-GCM) into the AFM-X vault and removed from their
            original location. Nothing is deleted until the encrypted copy is verified.
          </div>
          {!stateKnown && <div className="muted small">Checking vault state…</div>}
          {existingFlow && (
            <div
              className="copilot-recovery"
              style={{ borderColor: 'rgba(139,123,255,0.35)', background: 'rgba(139,123,255,0.07)', alignItems: 'flex-start' }}
            >
              <span className="copilot-review-title" style={{ fontSize: 12 }}>
                Vault already exists — use the vault password.
              </span>
              <span className="muted small">All locked items share one master password.</span>
              <span className="muted small">
                Know the password? You can change it from Manage Password — the current password is
                always required, and there is no bypass for a forgotten one.
              </span>
              <button
                className="btn secondary small"
                onClick={() => useVaultUiStore.getState().openPassword()}
                title="Create or change the vault master password"
              >
                Manage Password
              </button>
            </div>
          )}
          {sessionFlow && (
            <div className="copilot-recovery" style={{ borderColor: 'rgba(92,212,147,0.35)', background: 'rgba(92,212,147,0.08)' }}>
              <span className="copilot-review-title" style={{ fontSize: 12 }}>
                Vault session is active — no password needed.
              </span>
              <span className="muted small">Items are locked with the already-authenticated vault key.</span>
            </div>
          )}
          {!sessionFlow && (
            <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
              <span className="form-label" style={{ minWidth: 0 }}>{createFlow ? 'Password' : 'Vault password'}</span>
              <input
                ref={inputRef}
                className="form-input"
                type="password"
                value={password}
                autoFocus
                placeholder={createFlow ? `At least ${MIN_PASSWORD} characters` : 'Existing vault password'}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                aria-label="Vault password"
              />
            </label>
          )}
          {createFlow && (
            <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
              <span className="form-label" style={{ minWidth: 0 }}>Confirm Password</span>
              <input
                className="form-input"
                type="password"
                value={confirm}
                placeholder="Repeat the password"
                onChange={(e) => {
                  setConfirm(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                aria-label="Confirm vault password"
              />
            </label>
          )}
          <label className="form-row">
            <input
              type="checkbox"
              checked={requireAuthAfterRestart}
              onChange={(e) => setRequireAuthAfterRestart(e.target.checked)}
            />
            <span className="muted small">Lock after application restart (requires the password again)</span>
          </label>
          {error && <div className="error-banner">{error}</div>}
        </div>
        <div className="props-actions">
          <button className="btn secondary" onClick={() => useVaultUiStore.getState().closeLock()}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !stateKnown} onClick={() => void submit()}>
            {busy ? 'Securing…' : count === 1 ? 'Lock' : `Lock ${count} Items`}
          </button>
        </div>
      </div>
    </div>
  );
}
