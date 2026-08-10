import { useAgentStore } from '../../store/agentStore';
import { agentController } from '../../controllers/agentController';
import { useToastStore } from '../../store/toastStore';
import { semClass } from './tokens';
import { AlertIcon, CloseIcon } from './icons';

export function ConfirmationModal(): React.JSX.Element | null {
  const pending = useAgentStore((s) => s.session.pendingConfirmation);
  const status = useAgentStore((s) => s.session.status);
  const pushToast = useToastStore((s) => s.push);

  if (!pending || status !== 'awaiting_confirmation') return null;

  function respond(approved: boolean): void {
    void agentController.confirm(approved);
    if (!approved) {
      pushToast('info', 'Action cancelled', 'No destructive actions were executed.');
    }
  }

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Action requires confirmation">
      <div className="confirmation-modal">
        <div className={`confirmation-head ${semClass('danger')}`}>
          <AlertIcon size={18} />
          <span>ACTION REQUIRES CONFIRMATION</span>
          <button className="icon-btn" title="Cancel" onClick={() => respond(false)}>
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="confirmation-body">
          <div className="confirmation-summary">{pending.summary}</div>
          <div className="confirmation-steps">
            {pending.steps.map((s) => (
              <div key={s.stepId} className="confirmation-step">
                <div className="confirmation-step-label">{s.label}</div>
                <div className="confirmation-step-meta">
                  <span className={`risk-tag ${semClass('danger')}`}>{s.tool}</span>
                  <span className="muted small">{s.reason}</span>
                </div>
                <div className="confirmation-paths" title={s.affectedPaths.join('\n')}>
                  {s.affectedPaths.length} affected path{s.affectedPaths.length === 1 ? '' : 's'}
                </div>
              </div>
            ))}
          </div>
          <div className="confirmation-note muted small">
            This action is irreversible. The agent will not execute it without your approval.
          </div>
        </div>
        <div className="confirmation-actions">
          <button className="btn secondary" onClick={() => respond(false)}>
            CANCEL
          </button>
          <button className="btn danger" onClick={() => respond(true)}>
            CONFIRM
          </button>
        </div>
      </div>
    </div>
  );
}
