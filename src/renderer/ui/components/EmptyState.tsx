import type { ReactNode } from 'react';
import { semClass } from './tokens';
import type { SemanticColorState } from '../../../shared/colorLanguage';

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  hint?: string;
  action?: ReactNode;
  tone?: SemanticColorState;
  className?: string;
}

export function EmptyState({ icon, title, hint, action, tone = 'normal', className = '' }: EmptyStateProps): React.JSX.Element {
  return (
    <div className={`empty-state ${semClass(tone)} ${className}`}>
      {icon && <div className="empty-state-icon">{icon}</div>}
      <div className="empty-state-title">{title}</div>
      {hint && <div className="empty-state-hint">{hint}</div>}
      {action && <div className="empty-state-action">{action}</div>}
    </div>
  );
}
