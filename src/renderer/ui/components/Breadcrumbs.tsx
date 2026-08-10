import { explorerController } from '../../controllers/explorerController';
import { ChevronDownIcon } from './icons';

function splitPath(dir: string): string[] {
  const trimmed = dir.replace(/[\\/]+$/, '');
  if (!trimmed) return [];
  return trimmed.split(/[\\/]+/).filter((s) => s.length > 0);
}

function joinPath(segments: string[], count: number, original: string): string {
  const slice = segments.slice(0, count);
  if (slice.length === 1 && /^[A-Za-z]:$/.test(slice[0])) return slice[0] + '\\';
  let out = slice.join('\\');
  if (original.includes('/') && !original.includes('\\')) out = slice.join('/');
  return out;
}

export function Breadcrumbs({ dir }: { dir: string }): React.JSX.Element {
  const segments = splitPath(dir);
  if (segments.length === 0) return <div className="breadcrumbs" />;
  return (
    <div className="breadcrumbs" role="navigation" aria-label="Breadcrumb">
      {segments.map((seg, i) => {
        const p = joinPath(segments, i + 1, dir);
        const isLast = i === segments.length - 1;
        return (
          <span key={p} className="breadcrumb-seg">
            <button
              className={`breadcrumb-btn${isLast ? ' current' : ''}`}
              onClick={() => {
                if (!isLast) void explorerController.openDirectory(p);
              }}
              disabled={isLast}
              title={isLast ? dir : p}
            >
              {seg}
            </button>
            {!isLast && (
              <span className="breadcrumb-sep" aria-hidden="true">
                <ChevronDownIcon size={12} />
              </span>
            )}
          </span>
        );
      })}
    </div>
  );
}
