import { useEffect, useRef, useState } from 'react';
import { useVaultUiStore } from '../../store/vaultUiStore';
import { useVaultStore } from '../../store/vaultStore';
import { vaultController } from '../../controllers/vaultController';
import { useToastStore } from '../../store/toastStore';
import { semClass } from './tokens';
import { CloseIcon, LockIcon } from './icons';

const MIN_PASSWORD = 8;

/**
 * SECURE VAULT PASSWORD — the ONE shared password-management flow for the
 * Secure Vault. Opened from the Vault page ("Manage Vault Password") and from
 * the Lock dialog ("Manage Password"). Never duplicated: both entry points use
 * this single component, and the main process remains authoritative.
 *
 *  * Vault never initialized  → create flow (New + Confirm). The new password
 *    INITIALIZES the vault master key.
 *  * Vault initialized        → change flow (Current + New + Confirm). The
 *    current password is ALWAYS required and verified before anything changes.
 *
 * Passwords are sent only through the secure IPC boundary; the renderer never
 * receives or stores key material.
 */
export function VaultPasswordModal(): React.JSX.Element | null {
  const open = useVaultUiStore((s) => s.passwordOpen);
  const vaultInitialized = useVaultStore((s) => s.status?.initialized === true);
  const lockedCount = useVaultStore((s) => s.status?.lockedCount ?? 0);
  const stateKnown = useVaultStore((s) => s.loaded);
  const busy = useVaultStore((s) => s.busy);
  const pushToast = useToastStore((s) => s.push);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const currentRef = useRef<HTMLInputElement>(null);
  const newRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirm('');
      setError(null);
      setConfirmingReset(false);
      setResetError(null);
      // Load the REAL vault state so the create/change flow is never guessed.
      void vaultController.refresh();
    }
  }, [open]);

  async function doReset(): Promise<void> {
    setResetError(null);
    const err = await vaultController.resetEmpty();
    if (err) {
      setResetError(err);
      return;
    }
    pushToast('success', 'Vault reset', 'The empty vault metadata was cleared. Choose a new password below.', 3600);
    setConfirmingReset(false);
    setCurrentPassword('');
    setNewPassword('');
    setConfirm('');
  }

  if (!open) return null;
  const createFlow = !vaultInitialized;

  async function submit(): Promise<void> {
    setError(null);
    // Inline validation — the main process re-validates everything.
    if (newPassword.length < MIN_PASSWORD) {
      setError(`Password must be at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (newPassword !== confirm) {
      setError('New passwords do not match.');
      return;
    }
    if (!createFlow && currentPassword.length === 0) {
      setError('Enter the current vault password.');
      return;
    }
    const err = await vaultController.changePassword({
      // Only sent for an existing vault — the main process decides authority.
      currentPassword: createFlow ? undefined : currentPassword,
      newPassword,
      confirmNewPassword: confirm
    });
    if (err) {
      setError(err);
      return;
    }
    pushToast(
      'success',
      createFlow ? 'Vault password created' : 'Vault password changed',
      createFlow
        ? 'The Secure Vault master password is now active.'
        : 'The new password was verified against the vault before this change was committed.',
      3600
    );
    useVaultUiStore.getState().closePassword();
  }

  return (
    <div
      className="modal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) useVaultUiStore.getState().closePassword();
      }}
    >
      <div className="props-modal" role="dialog" aria-modal="true" aria-label="Secure vault password">
        <div className={`props-head ${semClass('storage')}`}>
          <span className="props-title">SECURE VAULT PASSWORD</span>
          <button className="icon-btn" title="Close (Esc)" onClick={() => useVaultUiStore.getState().closePassword()}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="props-body">
          <div className="confirmation-summary" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <LockIcon size={14} />
            {createFlow ? 'Create Vault Password' : 'Change Vault Password'}
          </div>
          <div className="muted small">
            {createFlow
              ? 'This password initializes the Secure Vault. It is derived with scrypt and never stored in plaintext.'
              : 'The current password is required before anything changes. Locked items keep decrypting — only the protected key material is re-wrapped.'}
          </div>
          {!stateKnown && <div className="muted small">Checking vault state…</div>}
          {!createFlow && (
            <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
              <span className="form-label" style={{ minWidth: 0 }}>Current password</span>
              <input
                ref={currentRef}
                className="form-input"
                type="password"
                value={currentPassword}
                autoFocus
                placeholder="Existing vault password"
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  setError(null);
                }}
                onKeyDown={(e) => e.key === 'Enter' && void submit()}
                aria-label="Current vault password"
              />
            </label>
          )}
          <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
            <span className="form-label" style={{ minWidth: 0 }}>New password</span>
            <input
              ref={createFlow ? newRef : undefined}
              className="form-input"
              type="password"
              value={newPassword}
              autoFocus={createFlow}
              placeholder={`At least ${MIN_PASSWORD} characters`}
              onChange={(e) => {
                setNewPassword(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              aria-label="New vault password"
            />
          </label>
          <label className="form-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 4 }}>
            <span className="form-label" style={{ minWidth: 0 }}>Confirm new password</span>
            <input
              className="form-input"
              type="password"
              value={confirm}
              placeholder="Repeat the new password"
              onChange={(e) => {
                setConfirm(e.target.value);
                setError(null);
              }}
              onKeyDown={(e) => e.key === 'Enter' && void submit()}
              aria-label="Confirm new vault password"
            />
          </label>
          <div className="muted small" style={{ marginTop: 4 }}>
            All locked items use the same vault master password.
          </div>

          {/* Forgot password — SAFE recovery path, only for an initialized
              vault holding ZERO locked items. Never available otherwise. */}
          {stateKnown && vaultInitialized && (
            lockedCount > 0 ? (
              <div className="muted small" style={{ marginTop: 10 }}>
                Password recovery is unavailable while the vault contains locked items.
              </div>
            ) : (
              <button
                className="btn secondary small"
                style={{ marginTop: 10 }}
                onClick={() => setConfirmingReset(true)}
                title="The password itself cannot be recovered — this clears an empty vault so a new password can be created"
              >
                Forgot password? Reset empty vault
              </button>
            )
          )}
          {error && <div className="error-banner">{error}</div>}
        </div>
        <div className="props-actions">
          <button className="btn secondary" onClick={() => useVaultUiStore.getState().closePassword()}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || !stateKnown} onClick={() => void submit()}>
            {busy ? 'Working…' : createFlow ? 'Create Password' : 'Change Password'}
          </button>
        </div>
      </div>

      {/* RESET EMPTY VAULT — explicit confirmation before anything is cleared. */}
      {confirmingReset && (
        <div
          className="modal-overlay"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setConfirmingReset(false);
          }}
        >
          <div className="props-modal" role="dialog" aria-modal="true" aria-label="Reset empty vault">
            <div className={`props-head ${semClass('danger')}`}>
              <span className="props-title">RESET EMPTY VAULT</span>
              <button className="icon-btn" title="Close (Esc)" onClick={() => setConfirmingReset(false)}>
                <CloseIcon size={14} />
              </button>
            </div>
            <div className="props-body">
              <div className="confirmation-summary">The current vault password cannot be recovered.</div>
              <div className="muted small" style={{ marginTop: 6 }}>
                This vault currently contains no locked items. Resetting it will remove only the
                existing vault security metadata and allow you to create a new vault password.
              </div>
              <div className="muted small" style={{ marginTop: 6 }}>
                No files will be deleted.
              </div>
              {resetError && <div className="error-banner">{resetError}</div>}
            </div>
            <div className="props-actions">
              <button className="btn secondary" onClick={() => setConfirmingReset(false)}>
                Cancel
              </button>
              <button className="btn primary" disabled={busy} onClick={() => void doReset()}>
                {busy ? 'Resetting…' : 'Reset Empty Vault'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
