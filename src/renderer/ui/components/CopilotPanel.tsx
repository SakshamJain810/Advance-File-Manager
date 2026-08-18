import { useEffect, useState } from 'react';
import { useCopilotStore } from '../../store/copilotStore';
import { copilotController } from '../../controllers/copilotController';
import { useAgentStore } from '../../store/agentStore';
import { useExplorerStore } from '../../store/explorerStore';
import { explorerController } from '../../controllers/explorerController';
import { useToastStore } from '../../store/toastStore';
import { formatBytes } from '../../../shared/agentTypes';
import { COPILOT_INSIGHT_LABELS, type CopilotActionPlan, type CopilotInsight } from '../../../shared/copilotTypes';
import { semClass } from './tokens';
import type { SemanticColorState } from '../../../shared/colorLanguage';
import { AlertIcon, AgentIcon, RefreshIcon, CheckIcon } from './icons';
import { EmptyState } from './EmptyState';

const SEVERITY_LABEL: Record<string, string> = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW' };

/**
 * Phase 20 — AFM-X Copilot. Compact, contextual intelligence surface.
 * Every insight is computed in the main process from REAL data; nothing here
 * touches the filesystem. Approved actions route through the EXISTING Agent
 * (its risk engine + confirmation gate still apply).
 */
export function CopilotPanel(): React.JSX.Element {
  const snapshot = useCopilotStore((s) => s.snapshot);
  const loading = useCopilotStore((s) => s.loading);
  const error = useCopilotStore((s) => s.error);
  const [input, setInput] = useState('');
  const [plan, setPlan] = useState<CopilotActionPlan | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const pushToast = useToastStore((s) => s.push);

  const agentStatus = useAgentStore((s) => s.session.status);

  useEffect(() => {
    void copilotController.refresh();
  }, []);

  useEffect(() => {
    if (agentStatus === 'completed') {
      const t = setTimeout(() => void copilotController.refresh(), 600);
      return () => clearTimeout(t);
    }
  }, [agentStatus]);

  async function doReview(insight: CopilotInsight): Promise<void> {
    const p = await copilotController.review(insight.id);
    if (p) {
      setPlan(p);
      setReviewing(true);
    }
  }

  function approve(): void {
    if (!plan) return;
    if (plan.automationDraft) {
      // Automation draft → user creates it explicitly (never silently).
      setReviewing(false);
      setPlan(null);
      return;
    }
    copilotController.approvePlan(plan);
    setMsg('Plan sent to the Agent — approve it there to execute.');
    setReviewing(false);
    setPlan(null);
  }

  async function createDraftAutomation(): Promise<void> {
    if (!plan?.automationDraft) return;
    const draft = plan.automationDraft;
    const ok = await copilotController.createAutomation({
      name: draft.name,
      description: draft.description,
      scopeDir: draft.scopeDir,
      trigger: { kind: 'weekly', day: 0, at: '09:00' },
      action: draft.actionLabel.toLowerCase().includes('cleanup') ? 'cleanup_report' : 'analyze'
    });
    if (ok) {
      pushToast('success', 'Automation created', `Weekly report-only analysis of ${draft.scopeDir} (nothing is deleted).`, 5000);
    }
    setReviewing(false);
    setPlan(null);
  }

  async function sendCommand(): Promise<void> {
    const text = input.trim();
    if (!text) return;
    setInput('');
    setMsg(null);
    const explorer = useExplorerStore.getState();
    const tab = explorer.tabs.find((t) => t.id === explorer.activeTabId);
    const res = await copilotController.respond(text, {
      currentDir: tab?.currentDir,
      selectedFiles: tab?.selectedPaths
    });
    if (!res) return;
    if (res.action === 'clarify' && res.message) setMsg(res.message);
    if (res.action === 'explain' && res.message) setMsg(res.message);
    if (res.action === 'show_files' && res.navigatePath) {
      const parent = res.navigatePath.replace(/[\\/][^\\/]*$/, '');
      if (parent && parent !== res.navigatePath) {
        void explorerController.openDirectory(parent);
        explorerController.selectSingle(res.navigatePath);
      }
    }
    if (res.action === 'approve' && res.plan) {
      setPlan(res.plan);
      setReviewing(true);
    }
  }

  const insights = snapshot?.insights ?? [];
  const activeId = snapshot?.activeInsightId ?? null;

  return (
    <div className="copilot-panel">
      <div className="copilot-header">
        <div className="copilot-title">
          <span className={`copilot-logo ${semClass('ai')}`}><AgentIcon size={15} /></span>
          <div>
            <div className="copilot-name">COPILOT</div>
            <div className={`copilot-status ${semClass(snapshot?.state === 'failed' ? 'error' : snapshot?.running ? 'executing' : snapshot?.insights.length ? 'success' : 'normal')}`}>
              <span className="status-dot" />
              {snapshot?.running ? 'ANALYZING' : snapshot?.state === 'failed' ? 'FAILED' : snapshot?.state === 'dismissed' ? 'DISMISSED' : snapshot?.state === 'action_available' ? 'ACTION AVAILABLE' : 'READY'}
            </div>
          </div>
        </div>
        <button className="icon-btn" title="Refresh Copilot (real data)" disabled={loading} onClick={() => void copilotController.refresh()}>
          <RefreshIcon size={14} />
        </button>
      </div>

      {error && <div className="banner error">{error}</div>}
      {msg && <div className="banner ok">{msg}</div>}

      {/* Honest vision state — never fabricated visual insights */}
      <div className="copilot-vision-row">
        <span className={`status-tag ${semClass(snapshot?.visionConfigured ? 'success' : 'normal')}`}>
          {snapshot?.visionConfigured ? 'Vision configured' : 'Vision not configured'}
        </span>
        <span className="muted small">
          {snapshot?.visionConfigured
            ? 'Visual insights are available through the provider.'
            : 'No visual insights are shown — filesystem intelligence works without vision.'}
        </span>
      </div>

      {loading && (
        <EmptyState title="Analyzing real drive data…" hint="Budget-capped scans — Explorer stays responsive." tone="executing" />
      )}

      {!loading && !error && snapshot && (
        <>
          {/* Overlap-safe recovery summary */}
          {snapshot.recovery.uniqueBytes > 0 && (
            <div className="copilot-recovery">
              <div className="copilot-recovery-main">
                <AlertIcon size={13} />
                Potential recovery: <strong>{formatBytes(snapshot.recovery.uniqueBytes)}</strong>
              </div>
              <div className="muted small">{snapshot.recovery.explanation}</div>
            </div>
          )}

          {/* Insufficient-data notes — honest, never guessed */}
          {snapshot.insufficient.length > 0 && (
            <div className="copilot-insufficient">
              {snapshot.insufficient.map((n) => (
                <div key={n} className="muted small">· {n}</div>
              ))}
            </div>
          )}

          {/* Review screen */}
          {reviewing && plan && (
            <div className="copilot-review">
              <div className="copilot-review-header">
                <span>REVIEW</span>
                <span className={`status-tag ${semClass(colorForPlanRisk(plan.risk))}`}>RISK: {plan.risk.toUpperCase()}</span>
              </div>
              <div className="copilot-review-title">{plan.title}</div>
              <div className="muted small">{plan.found}</div>
              <div className="muted small">{plan.why}</div>
              <div className="copilot-review-facts">
                <span>{plan.affectedPaths.length} affected file(s)</span>
                <span>{plan.affectedSizeBytes > 0 ? formatBytes(plan.affectedSizeBytes) : '—'}</span>
              </div>
              <div className="copilot-review-changes">
                {plan.plannedChanges.map((c) => (
                  <div key={c}>· {c}</div>
                ))}
              </div>
              {plan.automationDraft ? (
                <div className="copilot-review-draft">
                  <div className="muted small">{plan.automationDraft.triggerLabel} · {plan.automationDraft.actionLabel}</div>
                  <div className="muted small">{plan.automationDraft.scopeDir}</div>
                  <div className="copilot-actions">
                    <button className="primary small" onClick={() => void createDraftAutomation()}>
                      <CheckIcon size={12} /> Create Automation
                    </button>
                    <button className="small" onClick={() => { setReviewing(false); setPlan(null); }}>Not Now</button>
                  </div>
                </div>
              ) : (
                <div className="copilot-actions">
                  <button className="primary small" onClick={approve}><CheckIcon size={12} /> Approve</button>
                  <button className="small" onClick={() => { setReviewing(false); setPlan(null); }}>Cancel</button>
                </div>
              )}
            </div>
          )}

          {/* Insight cards */}
          {!reviewing && (
            <div className="copilot-insights">
              {insights.length === 0 && (
                <EmptyState
                  icon={<AlertIcon size={22} />}
                  title="No actionable insights right now"
                  hint={snapshot.insufficient.length > 0 ? 'See the notes above for what could not be determined.' : 'Run a refresh after files change to re-evaluate.'}
                />
              )}
              {insights.map((insight) => (
                <InsightCard
                  key={insight.id}
                  insight={insight}
                  active={insight.id === activeId}
                  onReview={() => void doReview(insight)}
                  onIgnore={() => void copilotController.dismiss(insight.id)}
                  onSuppress={() => void copilotController.ignoreKind(insight.kind)}
                />
              ))}
            </div>
          )}

          {/* Suppressed kinds can be restored */}
          {snapshot.suppressedKinds.length > 0 && (
            <div className="copilot-suppressed">
              <span className="muted small">Suppressed:</span>
              {snapshot.suppressedKinds.map((k) => (
                <button key={k} className="mini-btn" title="Restore this insight category" onClick={() => void copilotController.restoreKind(k)}>
                  {COPILOT_INSIGHT_LABELS[k]} ⟳
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {/* Contextual commands */}
      <div className="copilot-command-row">
        <input
          className="form-input"
          placeholder='Try "Fix this", "Why is this happening?", "Show me the files", "Refresh"'
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void sendCommand(); }}
        />
        <button className="primary small" onClick={() => void sendCommand()}>Go</button>
      </div>
    </div>
  );
}

function InsightCard({ insight, active, onReview, onIgnore, onSuppress }: {
  insight: CopilotInsight;
  active: boolean;
  onReview(): void;
  onIgnore(): void;
  onSuppress(): void;
}): React.JSX.Element {
  return (
    <div className={`copilot-insight${active ? ' active' : ''} ${semClass(severityClass(insight.severity))}`}>
      <div className="copilot-insight-head">
        <span className={`copilot-severity ${semClass(severityClass(insight.severity))}`}>{SEVERITY_LABEL[insight.severity]}</span>
        <span className="copilot-insight-title" title={insight.title}>{insight.title}</span>
        <span className="copilot-insight-scope muted small" title={insight.scope}>{insight.scopeLabel}</span>
      </div>
      <div className="copilot-insight-body">
        <div className="muted small">{insight.evidence}</div>
        <div className="muted small">{insight.reason}</div>
      </div>
      <div className="copilot-insight-actions">
        <button className="mini-btn" onClick={onReview} title="Show what would change and approve through the Agent">Review</button>
        <button className="mini-btn" onClick={onReview} title="Build the plan and route it through the Agent (its confirmation still applies)">Fix</button>
        {insight.affectedPaths.length > 0 && (
          <button className="mini-btn" title="Open the affected files in Explorer">Files</button>
        )}
        <button className="mini-btn" onClick={onIgnore} title="Dismiss this insight (session only)">Ignore</button>
        <button className="mini-btn" onClick={onSuppress} title="Never show this insight category again (explicit)">Don't show again</button>
      </div>
    </div>
  );
}

function severityClass(sev: string): SemanticColorState {
  if (sev === 'critical') return 'danger';
  if (sev === 'high') return 'warning';
  return 'normal';
}

function colorForPlanRisk(risk: string): SemanticColorState {
  if (risk === 'critical' || risk === 'high') return 'danger';
  if (risk === 'medium') return 'warning';
  return 'success';
}
