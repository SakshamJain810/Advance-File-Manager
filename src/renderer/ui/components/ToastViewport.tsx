import { useToastStore } from '../../store/toastStore';
import { CloseIcon, CheckIcon, AlertIcon, AgentIcon } from './icons';
import type { ToastKind } from '../../store/toastStore';

function ToastIcon({ kind }: { kind: ToastKind }): React.JSX.Element {
  switch (kind) {
    case 'success':
      return <CheckIcon size={14} />;
    case 'error':
      return <AlertIcon size={14} />;
    case 'warning':
      return <AlertIcon size={14} />;
    case 'ai':
      return <AgentIcon size={14} />;
    default:
      return <AlertIcon size={14} />;
  }
}

export function ToastViewport(): React.JSX.Element {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div className="toast-viewport" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-icon">
            <ToastIcon kind={t.kind} />
          </span>
          <div className="toast-body">
            <div className="toast-title">{t.title}</div>
            {t.message && <div className="toast-message">{t.message}</div>}
          </div>
          <button className="toast-close" title="Dismiss" onClick={() => dismiss(t.id)}>
            <CloseIcon size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
