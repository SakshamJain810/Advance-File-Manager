import { semClass } from './tokens';
import type { SemanticColorState } from '../../../shared/colorLanguage';

export interface StorageBarProps {
  /** 0..1 fraction used. */
  percent: number;
  size?: 'sm' | 'md' | 'lg';
  label?: string;
  showLabel?: boolean;
}

function tone(percent: number): SemanticColorState {
  if (percent >= 0.92) return 'danger';
  if (percent >= 0.8) return 'warning';
  return 'storage';
}

export function StorageBar({ percent, size = 'md', label, showLabel = false }: StorageBarProps): React.JSX.Element {
  const clamped = Math.max(0, Math.min(1, percent));
  const cls = `storage-bar ${size === 'sm' ? 'sm' : size === 'lg' ? 'lg' : ''} ${semClass(tone(clamped))}`;
  return (
    <div className="storage-wrap">
      {showLabel && label && (
        <div className="storage-label">
          <span>{label}</span>
          <span>{Math.round(clamped * 100)}%</span>
        </div>
      )}
      <div className={cls} role="progressbar" aria-valuenow={Math.round(clamped * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="storage-fill" style={{ width: `${clamped * 100}%` }} />
      </div>
    </div>
  );
}

export function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB'];
  let v = bytes;
  let i = -1;
  do {
    v /= 1024;
    i += 1;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
}
