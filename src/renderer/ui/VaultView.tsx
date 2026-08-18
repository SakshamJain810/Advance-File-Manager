import { useEffect, useState } from 'react';
import { useVaultStore } from '../store/vaultStore';
import { useVaultUiStore } from '../store/vaultUiStore';
import { vaultController } from '../controllers/vaultController';
import { explorerController } from '../controllers/explorerController';
import { useToastStore } from '../store/toastStore';
import { formatBytes } from '../../shared/agentTypes';
import { semClass } from './components/tokens';
import { LockIcon, FolderIcon, FileGenericIcon, UnlockIcon } from './components/icons';

function formatDate(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

export function VaultView(): React.JSX.Element {
  const status = useVaultStore((s) => s.status);
  const items = useVaultStore((s) => s.items);
  const settings = useVaultStore((s) => s.settings);
  const loaded = useVaultStore((s) => s.loaded);
  const busy = useVaultStore((s) => s.busy);
  const error = useVaultStore((s) => s.error);
  const pushToast = useToastStore((s) => s.push);
  const [timeoutDraft, setTimeoutDraft] = useState('5');

  useEffect(() => {
    void vaultController.refresh();
  }, []);

  useEffect(() => {
    if (settings) setTimeoutDraft(String(settings.sessionTimeoutMinutes));
  }, [settings]);

  const authenticated = status?.authenticated === true;

  async function unlockItem(id: string, label: string): Promise<void> {
    if (authenticated) {
      const ok = await vaultController.unlock({ ids: [id] });
      if (ok) pushToast('success', 'Unlocked', `${label} restored.`, 2600);
    } else {
      useVaultUiStore.getState().openUnlock([id], label);
    }
  }

  async function unlockAll(): Promise<void> {
    if (items.length === 0) return;
    if (authenticated) {
      const ok = await vaultController.unlock({ ids: items.map((i) => i.id) });
      if (ok) pushToast('success', 'Unlocked', `${items.length} item(s) restored.`, 3200);
    } else {
      useVaultUiStore.getState().openUnlock(items.map((i) => i.id), `${items.length} locked item(s)`);
    }
  }

  async function saveTimeout(): Promise<void> {
    const minutes = parseInt(timeoutDraft, 10);
    if (!Number.isFinite(minutes) || minutes < 0) {
      pushToast('error', 'Invalid timeout', 'Enter minutes (0 = never expire).');
      return;
    }
    const ok = await vaultController.saveSettings({ sessionTimeoutMinutes: minutes });
    if (ok) pushToast('success', 'Saved', 'Session timeout updated.', 2000);
  }

  return (
    <div className="panel">
      <div className="panel-header">Secure Vault</div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {!loaded && <div className="empty-hint">Loading vault status…</div>}
        {loaded && (
          <>
            {/* Security / Vault status */}
            <div className="settings-vision">
              <span className="settings-vision-icon"><LockIcon size={16} /></span>
              <div className="settings-vision-body">
                <div className="settings-vision-title">
                  Vault status
                  <span className={`status-tag ${semClass(status?.initialized ? 'success' : 'normal')}`}>
                    {status?.initialized ? 'Protected' : 'Empty'}
                  </span>
                  <span className={`status-tag ${semClass(authenticated ? 'success' : 'warning')}`}>
                    {authenticated ? 'AUTHENTICATED' : 'LOCKED'}
                  </span>
                </div>
                <div className="muted small">
                  {status?.lockedCount ?? 0} locked item(s) · AES-256-GCM encrypted at rest ·
                  key derived with scrypt (never stored in plaintext)
                </div>
              </div>
            </div>

            {/* Password management — the SINGLE master password for all locked
                items. Opens the same shared flow as the Lock dialog. */}
            <h4 className="dashboard-h4">Security</h4>
            <div className="form-row">
              <button
                className="btn secondary"
                disabled={busy}
                onClick={() => useVaultUiStore.getState().openPassword()}
                title="Create or change the vault master password"
              >
                Manage Vault Password
              </button>
              <span className="muted small">
                All locked items use the same vault master password.
              </span>
            </div>

            {/* Enforced authentication policy — read-only, always secure. */}
            <h4 className="dashboard-h4">Security policy</h4>
            <div className="sidebar-card" style={{ gap: 6 }}>
              <div className="muted small">
                Authentication is required for:{' '}
                {(status?.requireAuthFor ?? []).map((op) => (
                  <span key={op} className="status-tag" style={{ marginRight: 4 }}>{op}</span>
                ))}
              </div>
              <div className="muted small">
                Copy / move / share / delete are blocked entirely while an item is locked — locked
                content never exists in plaintext on disk.
              </div>
            </div>

            {/* Settings */}
            <h4 className="dashboard-h4">Security settings</h4>
            <div className="form-row">
              <label className="form-label">Security timeout (minutes)</label>
              <input
                className="form-input time-input"
                type="number"
                min={0}
                value={timeoutDraft}
                onChange={(e) => setTimeoutDraft(e.target.value)}
                aria-label="Session timeout minutes"
              />
              <button className="btn secondary small" onClick={() => void saveTimeout()}>
                Save
              </button>
            </div>
            <div className="form-row">
              <label className="form-label">
                <input
                  type="checkbox"
                  checked={settings?.requireAuthAfterRestart ?? true}
                  onChange={(e) => void vaultController.saveSettings({ requireAuthAfterRestart: e.target.checked })}
                />
                Require authentication after restart
              </label>
            </div>
            <div className="muted small-note">
              When enabled, the vault password is required again after restarting AFM-X. When
              disabled, the master key survives restarts inside the OS-encrypted credential store —
              never in plaintext.
            </div>

            {/* Locked items */}
            <h4 className="dashboard-h4">Locked items ({items.length})</h4>
            {items.length === 0 && (
              <div className="empty-hint">
                No items are locked. Right-click a file or folder and choose “Lock” to secure it here.
              </div>
            )}
            <div className="result-list">
              {items.map((item) => (
                <div key={item.id} className="result-row">
                  <span className={`result-icon ${semClass('storage')}`}>
                    {item.kind === 'directory' ? <FolderIcon size={14} /> : <FileGenericIcon size={14} />}
                  </span>
                  <span className="result-name" title={item.originalPath}>{item.name}</span>
                  <span className="muted small result-path" title={item.originalPath}>{item.originalPath}</span>
                  <span className="muted small" style={{ fontFamily: 'var(--font-mono)' }}>
                    {item.kind === 'directory' ? 'folder' : formatBytes(item.size)} · {formatDate(item.lockedAt)}
                  </span>
                  <span className="result-actions">
                    <button
                      title="Restore to its original location"
                      onClick={() => void unlockItem(item.id, item.name)}
                    >
                      <UnlockIcon size={12} /> Unlock
                    </button>
                    <button
                      title="Open the original location"
                      onClick={() => void explorerController.openDirectory(item.originalPath)}
                    >
                      Location
                    </button>
                  </span>
                </div>
              ))}
            </div>
            {items.length > 1 && (
              <div className="props-actions" style={{ padding: 0, border: 0 }}>
                <button className="btn primary small" disabled={busy} onClick={() => void unlockAll()}>
                  Unlock all ({items.length})
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
