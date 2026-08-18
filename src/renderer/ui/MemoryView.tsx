import { useEffect, useState } from 'react';
import { useFileMemoryStore } from '../store/fileMemoryStore';
import { fileMemoryController } from '../controllers/fileMemoryController';
import { MEMORY_TYPE_LABELS, type MemoryType } from '../../shared/memoryTypes';

const TYPE_OPTIONS: MemoryType[] = ['preference', 'location_hint', 'workflow_preference', 'project_context'];

function formatWhen(ms: number): string {
  const d = new Date(ms);
  const now = Date.now();
  const mins = Math.round((now - ms) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return d.toLocaleDateString();
}

export function MemoryView(): React.JSX.Element {
  const entries = useFileMemoryStore((s) => s.entries);
  const loaded = useFileMemoryStore((s) => s.loaded);
  const loading = useFileMemoryStore((s) => s.loading);
  const error = useFileMemoryStore((s) => s.error);

  const [type, setType] = useState<MemoryType>('location_hint');
  const [label, setLabel] = useState('');
  const [path, setPath] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void fileMemoryController.load();
  }, []);

  async function add(): Promise<void> {
    const trimmed = label.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    await fileMemoryController.add({ type, label: trimmed, path: path.trim() || null, note: note.trim() });
    setSaving(false);
    setLabel('');
    setPath('');
    setNote('');
  }

  return (
    <div className="panel">
      <div className="panel-header">
        File Memory
        <button className="btn secondary small" title="Re-check every remembered path against the real filesystem" onClick={() => void fileMemoryController.verify()}>
          Verify paths
        </button>
        <button className="icon-btn" title="Refresh" onClick={() => void fileMemoryController.load()}>⟳</button>
        <button className="danger" title="Delete all memory" onClick={() => void fileMemoryController.clear()}>Clear all</button>
      </div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {!loaded && !loading && <div className="empty-hint">Loading…</div>}

        <div className="form-row">
          <select className="toolbar-select" value={type} onChange={(e) => setType(e.target.value as MemoryType)}>
            {TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>{MEMORY_TYPE_LABELS[t]}</option>
            ))}
          </select>
          <input className="form-input" placeholder="Label, e.g. AI projects" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className="form-row">
          <input className="form-input" placeholder="Path (optional), e.g. D:\Projects" value={path} onChange={(e) => setPath(e.target.value)} />
        </div>
        <div className="form-row">
          <input className="form-input" placeholder="Note (optional), e.g. my AI work usually lives here" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <div className="form-row">
          <button className="primary" disabled={saving || !label.trim()} onClick={() => void add()}>
            {saving ? 'Saving…' : 'Save memory'}
          </button>
        </div>

        {loaded && entries.length === 0 && (
          <div className="empty-hint">
            No memory yet. Save preferences like “My AI projects are in D:\Projects” so the agent can resolve them later.
          </div>
        )}
        {loaded && entries.some((e) => e.stale) && (
          <div className="banner warn">
            {entries.filter((e) => e.stale).length} remembered path(s) no longer exist on disk. Stale memories are never silently redirected — update or delete them.
          </div>
        )}
        <div className="result-list">
          {entries.map((e) => (
            <MemoryRow key={e.id} id={e.id} />
          ))}
        </div>
        <div className="muted small-note">
          Memory is stored locally and never overrides an explicit instruction. Passwords, tokens and file contents are never stored.
        </div>
      </div>
    </div>
  );
}

function MemoryRow({ id }: { id: string }): React.JSX.Element {
  const entry = useFileMemoryStore((s) => s.entries.find((e) => e.id === id));
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(entry?.label ?? '');
  const [path, setPath] = useState(entry?.path ?? '');
  const [note, setNote] = useState(entry?.note ?? '');
  if (!entry) return <></>;
  const entryId = entry.id;

  async function save(): Promise<void> {
    await fileMemoryController.update(entryId, { label, path: path || null, note });
    setEditing(false);
  }

  return (
    <div className={`result-row memory-row${entry.disabled ? ' disabled' : ''}`}>
      {editing ? (
        <div className="memory-edit">
          <span className="badge">{MEMORY_TYPE_LABELS[entry.type]}</span>
          <input className="form-input" value={label} onChange={(e) => setLabel(e.target.value)} />
          <input className="form-input" value={path} onChange={(e) => setPath(e.target.value)} />
          <input className="form-input" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="primary" onClick={() => void save()}>Save</button>
          <button onClick={() => setEditing(false)}>Cancel</button>
        </div>
      ) : (
        <>
          <span className="badge">{MEMORY_TYPE_LABELS[entry.type]}</span>
          <span className="result-name">{entry.label}</span>
          {entry.path && <span className="muted small memory-path" title={entry.path}>{entry.path}</span>}
          {entry.note && <span className="muted small">{entry.note}</span>}
          {entry.stale && <span className="status-tag stale">Stale — path missing</span>}
          {entry.disabled && <span className="status-tag">Disabled</span>}
          {entry.path && (
            <span className="muted small" title="Last verified against the filesystem">
              {entry.lastVerified ? `verified ${formatWhen(entry.lastVerified)}` : 'never verified'}
            </span>
          )}
          <span className="result-actions">
            <button onClick={() => void fileMemoryController.update(entry.id, { disabled: !entry.disabled })}>
              {entry.disabled ? 'Enable' : 'Disable'}
            </button>
            <button onClick={() => { setLabel(entry.label); setPath(entry.path ?? ''); setNote(entry.note); setEditing(true); }}>Edit</button>
            <button className="danger" onClick={() => void fileMemoryController.remove(entry.id)}>Delete</button>
          </span>
        </>
      )}
    </div>
  );
}
