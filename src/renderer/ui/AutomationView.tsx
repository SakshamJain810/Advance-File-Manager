import { useEffect, useState } from 'react';
import { useAutomationStore } from '../store/automationStore';
import { automationController } from '../controllers/automationController';
import type { AutomationActionKind, AutomationTrigger } from '../../shared/types';

const TRIGGER_KINDS: { value: AutomationTrigger['kind']; label: string }[] = [
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'storage_threshold', label: 'Storage threshold' }
];

const ACTIONS: { value: AutomationActionKind; label: string }[] = [
  { value: 'analyze', label: 'Analyze folder' },
  { value: 'cleanup_report', label: 'Cleanup report (review only)' },
  { value: 'find_duplicates', label: 'Find duplicates (report only)' },
  { value: 'large_files_report', label: 'Large files report' }
];

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function triggerLabel(t: AutomationTrigger): string {
  switch (t.kind) {
    case 'daily':
      return `Daily at ${t.at}`;
    case 'weekly':
      return `Weekly on ${DAYS[t.day] ?? '?'} at ${t.at}`;
    case 'monthly':
      return `Monthly on day ${t.dayOfMonth} at ${t.at}`;
    case 'storage_threshold':
      return `When ${t.drive} reaches ${t.percent}%`;
  }
}

function actionLabel(a: AutomationActionKind): string {
  return ACTIONS.find((x) => x.value === a)?.label ?? a;
}

export function AutomationView(): React.JSX.Element {
  const tasks = useAutomationStore((s) => s.tasks);
  const loaded = useAutomationStore((s) => s.loaded);
  const loading = useAutomationStore((s) => s.loading);
  const error = useAutomationStore((s) => s.error);
  const runningId = useAutomationStore((s) => s.runningId);
  const lastResults = useAutomationStore((s) => s.lastResults);

  const [showForm, setShowForm] = useState(false);

  useEffect(() => {
    void automationController.load();
  }, []);

  return (
    <div className="panel">
      <div className="panel-header">
        Automation Center
        <button className="icon-btn" title="Refresh" onClick={() => void automationController.load()}>⟳</button>
        <button className="primary" onClick={() => setShowForm((v) => !v)}>{showForm ? 'Close form' : 'New automation'}</button>
      </div>
      <div className="panel-body">
        {error && <div className="banner error">{error}</div>}
        {showForm && <AutomationForm onDone={() => setShowForm(false)} />}

        <div className="muted small-note" style={{ margin: '8px 0' }}>
          Every automation runs ANALYZE → NOTIFY → APPROVAL. A run produces a report only — it never
          deletes or moves anything by itself.
        </div>

        {!loaded && !loading && <div className="empty-hint">Loading…</div>}
        {loaded && tasks.length === 0 && (
          <div className="empty-hint">No automations yet. Create one, e.g. “Every Sunday analyze Downloads”.</div>
        )}

        <div className="result-list">
          {tasks.map((t) => (
            <AutomationRow key={t.id} id={t.id} running={runningId === t.id} />
          ))}
        </div>

        {lastResults.length > 0 && (
          <>
            <h4 className="section-title">Recent runs</h4>
            <div className="result-list">
              {lastResults.map((r, i) => (
                <div key={`${r.taskId}-${r.ranAt}-${i}`} className={`result-row ${r.status === 'ok' ? '' : 'is-error'}`}>
                  <span className="badge">{r.status === 'ok' ? 'OK' : 'FAILED'}</span>
                  <span className="result-name">{r.taskName}</span>
                  <span className="muted small">{r.summary}</span>
                  <span className="muted small">{new Date(r.ranAt).toLocaleString()}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function AutomationRow({ id, running }: { id: string; running: boolean }): React.JSX.Element {
  const task = useAutomationStore((s) => s.tasks.find((t) => t.id === id));
  const [editing, setEditing] = useState(false);
  if (!task) return <></>;

  if (editing) {
    return (
      <AutomationEditForm
        id={task.id}
        onDone={() => setEditing(false)}
        onCancel={() => setEditing(false)}
      />
    );
  }

  return (
    <div className={`result-row automation-row${task.enabled ? '' : ' disabled'}`}>
      <span className="result-name" title={task.description}>{task.name}</span>
      <span className="muted small">{triggerLabel(task.trigger)}</span>
      <span className="muted small">{actionLabel(task.action)}</span>
      <span className="muted small" title={task.scopeDir}>{task.scopeDir}</span>
      <span className={`status-tag${task.enabled ? ' ok' : ''}`}>{task.enabled ? 'Enabled' : 'Disabled'}</span>
      {task.lastRun && (
        <span className="muted small">
          Last: {task.lastStatus} · {new Date(task.lastRun).toLocaleString()}
        </span>
      )}
      <span className="result-actions">
        <button disabled={running} onClick={() => void automationController.runNow(task.id)}>
          {running ? 'Running…' : 'Run now'}
        </button>
        <button onClick={() => void automationController.update(task.id, { enabled: !task.enabled })}>
          {task.enabled ? 'Disable' : 'Enable'}
        </button>
        <button onClick={() => setEditing(true)}>Edit</button>
        <button className="danger" onClick={() => void automationController.remove(task.id)}>Delete</button>
      </span>
    </div>
  );
}

interface FormProps {
  onDone(): void;
  onCancel?(): void;
  id?: string;
}

function useFormState() {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerKind, setTriggerKind] = useState<AutomationTrigger['kind']>('daily');
  const [at, setAt] = useState('09:00');
  const [day, setDay] = useState(0);
  const [dayOfMonth, setDayOfMonth] = useState(1);
  const [drive, setDrive] = useState('C:');
  const [percent, setPercent] = useState(90);
  const [action, setAction] = useState<AutomationActionKind>('analyze');
  const [scopeDir, setScopeDir] = useState('');
  const [policy, setPolicy] = useState<'report_only' | 'propose_actions'>('report_only');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return {
    name, setName, description, setDescription, triggerKind, setTriggerKind, at, setAt, day, setDay,
    dayOfMonth, setDayOfMonth, drive, setDrive, percent, setPercent, action, setAction, scopeDir, setScopeDir,
    policy, setPolicy, saving, setSaving, error, setError
  };
}

function AutomationForm({ onDone }: FormProps): React.JSX.Element {
  const f = useFormState();

  function buildTrigger(): AutomationTrigger | null {
    switch (f.triggerKind) {
      case 'daily':
        return { kind: 'daily', at: f.at };
      case 'weekly':
        return { kind: 'weekly', day: f.day, at: f.at };
      case 'monthly':
        return { kind: 'monthly', dayOfMonth: f.dayOfMonth, at: f.at };
      case 'storage_threshold':
        return { kind: 'storage_threshold', drive: f.drive, percent: f.percent };
    }
  }

  async function save(): Promise<void> {
    if (!f.name.trim() || !f.scopeDir.trim() || f.saving) return;
    const trigger = buildTrigger();
    if (!trigger) return;
    f.setSaving(true);
    const ok = await automationController.create({
      name: f.name.trim(),
      description: f.description.trim(),
      trigger,
      action: f.action,
      scopeDir: f.scopeDir.trim(),
      policy: f.policy
    });
    f.setSaving(false);
    if (ok) onDone();
  }

  return (
    <div className="automation-form">
      <div className="form-row">
        <input className="form-input" placeholder="Name, e.g. Sunday Downloads analysis" value={f.name} onChange={(e) => f.setName(e.target.value)} />
      </div>
      <div className="form-row">
        <input className="form-input" placeholder="Description (optional)" value={f.description} onChange={(e) => f.setDescription(e.target.value)} />
      </div>
      <div className="form-row">
        <select className="toolbar-select" value={f.triggerKind} onChange={(e) => f.setTriggerKind(e.target.value as AutomationTrigger['kind'])}>
          {TRIGGER_KINDS.map((k) => (
            <option key={k.value} value={k.value}>{k.label}</option>
          ))}
        </select>
        {f.triggerKind === 'daily' && <input className="form-input time-input" value={f.at} onChange={(e) => f.setAt(e.target.value)} placeholder="09:00" />}
        {f.triggerKind === 'weekly' && (
          <>
            <select className="toolbar-select" value={f.day} onChange={(e) => f.setDay(Number(e.target.value))}>
              {DAYS.map((d, i) => (
                <option key={d} value={i}>{d}</option>
              ))}
            </select>
            <input className="form-input time-input" value={f.at} onChange={(e) => f.setAt(e.target.value)} placeholder="09:00" />
          </>
        )}
        {f.triggerKind === 'monthly' && (
          <>
            <input className="form-input num-input" type="number" min={1} max={31} value={f.dayOfMonth} onChange={(e) => f.setDayOfMonth(Number(e.target.value))} />
            <input className="form-input time-input" value={f.at} onChange={(e) => f.setAt(e.target.value)} placeholder="09:00" />
          </>
        )}
        {f.triggerKind === 'storage_threshold' && (
          <>
            <input className="form-input drive-input" value={f.drive} onChange={(e) => f.setDrive(e.target.value)} placeholder="C:" />
            <input className="form-input num-input" type="number" min={1} max={100} value={f.percent} onChange={(e) => f.setPercent(Number(e.target.value))} />
            <span className="muted small">%</span>
          </>
        )}
      </div>
      <div className="form-row">
        <select className="toolbar-select" value={f.action} onChange={(e) => f.setAction(e.target.value as AutomationActionKind)}>
          {ACTIONS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
        <input className="form-input" placeholder="Scope folder, e.g. C:\Users\you\Downloads" value={f.scopeDir} onChange={(e) => f.setScopeDir(e.target.value)} />
      </div>
      <div className="form-row">
        <label className="form-label">
          <input type="radio" checked={f.policy === 'report_only'} onChange={() => f.setPolicy('report_only')} />
          Report only (safe default)
        </label>
        <label className="form-label">
          <input type="radio" checked={f.policy === 'propose_actions'} onChange={() => f.setPolicy('propose_actions')} />
          Propose actions (review before any change)
        </label>
      </div>
      {f.policy === 'propose_actions' && (
        <div className="banner warn">Propose-actions mode creates a reviewable proposal — nothing is executed without your confirmation.</div>
      )}
      <div className="form-row">
        <button className="primary" disabled={f.saving || !f.name.trim() || !f.scopeDir.trim()} onClick={() => void save()}>
          {f.saving ? 'Saving…' : 'Create automation'}
        </button>
        {f.error && <span className="banner error">{f.error}</span>}
      </div>
    </div>
  );
}

function AutomationEditForm({ id, onDone, onCancel }: FormProps & { id: string }): React.JSX.Element {
  const task = useAutomationStore((s) => s.tasks.find((t) => t.id === id));
  const f = useFormState();
  const [ready, setReady] = useState(false);

  // Hydrate once from the real task.
  if (!ready && task) {
    f.setName(task.name);
    f.setDescription(task.description);
    f.setTriggerKind(task.trigger.kind);
    if (task.trigger.kind !== 'storage_threshold') f.setAt(task.trigger.at);
    if (task.trigger.kind === 'weekly') f.setDay(task.trigger.day);
    if (task.trigger.kind === 'monthly') f.setDayOfMonth(task.trigger.dayOfMonth);
    if (task.trigger.kind === 'storage_threshold') {
      f.setDrive(task.trigger.drive);
      f.setPercent(task.trigger.percent);
    }
    f.setAction(task.action);
    f.setScopeDir(task.scopeDir);
    f.setPolicy(task.policy);
    setReady(true);
  }
  if (!task) return <></>;

  function buildTrigger(): AutomationTrigger | null {
    switch (f.triggerKind) {
      case 'daily':
        return { kind: 'daily', at: f.at };
      case 'weekly':
        return { kind: 'weekly', day: f.day, at: f.at };
      case 'monthly':
        return { kind: 'monthly', dayOfMonth: f.dayOfMonth, at: f.at };
      case 'storage_threshold':
        return { kind: 'storage_threshold', drive: f.drive, percent: f.percent };
    }
  }

  async function save(): Promise<void> {
    if (!f.name.trim() || f.saving) return;
    const trigger = buildTrigger();
    if (!trigger) return;
    f.setSaving(true);
    const ok = await automationController.update(id, {
      name: f.name.trim(),
      description: f.description.trim(),
      trigger,
      action: f.action,
      scopeDir: f.scopeDir.trim(),
      policy: f.policy
    });
    f.setSaving(false);
    if (ok) onDone();
  }

  return (
    <div className="automation-form">
      <div className="form-row">
        <input className="form-input" value={f.name} onChange={(e) => f.setName(e.target.value)} />
      </div>
      <div className="form-row">
        <select className="toolbar-select" value={f.triggerKind} onChange={(e) => f.setTriggerKind(e.target.value as AutomationTrigger['kind'])}>
          {TRIGGER_KINDS.map((k) => (
            <option key={k.value} value={k.value}>{k.label}</option>
          ))}
        </select>
        {f.triggerKind !== 'storage_threshold' && (
          <input className="form-input time-input" value={f.at} onChange={(e) => f.setAt(e.target.value)} />
        )}
        {f.triggerKind === 'weekly' && (
          <select className="toolbar-select" value={f.day} onChange={(e) => f.setDay(Number(e.target.value))}>
            {DAYS.map((d, i) => (
              <option key={d} value={i}>{d}</option>
            ))}
          </select>
        )}
        {f.triggerKind === 'monthly' && (
          <input className="form-input num-input" type="number" min={1} max={31} value={f.dayOfMonth} onChange={(e) => f.setDayOfMonth(Number(e.target.value))} />
        )}
        {f.triggerKind === 'storage_threshold' && (
          <>
            <input className="form-input drive-input" value={f.drive} onChange={(e) => f.setDrive(e.target.value)} />
            <input className="form-input num-input" type="number" min={1} max={100} value={f.percent} onChange={(e) => f.setPercent(Number(e.target.value))} />
            <span className="muted small">%</span>
          </>
        )}
      </div>
      <div className="form-row">
        <select className="toolbar-select" value={f.action} onChange={(e) => f.setAction(e.target.value as AutomationActionKind)}>
          {ACTIONS.map((a) => (
            <option key={a.value} value={a.value}>{a.label}</option>
          ))}
        </select>
        <input className="form-input" value={f.scopeDir} onChange={(e) => f.setScopeDir(e.target.value)} />
      </div>
      <div className="form-row">
        <label className="form-label">
          <input type="radio" checked={f.policy === 'report_only'} onChange={() => f.setPolicy('report_only')} />
          Report only
        </label>
        <label className="form-label">
          <input type="radio" checked={f.policy === 'propose_actions'} onChange={() => f.setPolicy('propose_actions')} />
          Propose actions (review first)
        </label>
      </div>
      <div className="form-row">
        <button className="primary" disabled={f.saving} onClick={() => void save()}>{f.saving ? 'Saving…' : 'Save'}</button>
        <button onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
