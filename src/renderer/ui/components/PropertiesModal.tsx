import { usePropertiesStore } from '../../store/propertiesStore';
import { propertiesController } from '../../controllers/propertiesController';
import { formatBytesShort } from './StorageBar';
import { semClass } from './tokens';
import { CloseIcon, CopyIcon } from './icons';

function fmtDate(ms: number | null): string {
  if (!ms || ms <= 0) return '—';
  return new Date(ms).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  });
}

/** Properties for a real file/folder — every value comes from the OS. */
export function PropertiesModal(): React.JSX.Element | null {
  const path = usePropertiesStore((s) => s.path);
  const props = usePropertiesStore((s) => s.props);
  const hash = usePropertiesStore((s) => s.hash);
  const loading = usePropertiesStore((s) => s.loading);
  const hashing = usePropertiesStore((s) => s.hashing);
  const error = usePropertiesStore((s) => s.error);
  const preview = usePropertiesStore((s) => s.preview);
  const previewLoading = usePropertiesStore((s) => s.previewLoading);

  if (!path) return null;

  const rows: { label: string; value: string }[] = props
    ? [
        { label: 'Name', value: props.name },
        { label: 'Type', value: props.kind === 'directory' ? 'Folder' : props.extension ? `${props.extension.toUpperCase()} file` : 'File' },
        { label: 'Location', value: props.path },
        { label: 'Size', value: props.kind === 'file' ? formatBytesShort(props.size) : `${formatBytesShort(props.size)} (${props.itemCount ?? '?'} items${props.itemScanTruncated ? ', truncated scan' : ''})` },
        { label: 'Created', value: fmtDate(props.created) },
        { label: 'Modified', value: fmtDate(props.modified) },
        { label: 'Accessed', value: fmtDate(props.accessed) },
        { label: 'Attributes', value: props.attributes.length > 0 ? props.attributes.join(', ') : 'None' },
        { label: 'Owner', value: props.owner ?? 'N/A' },
        { label: 'Readable', value: props.readable ? 'Yes' : 'No' },
        { label: 'Writable', value: props.writable ? 'Yes' : 'No' }
      ]
    : [];

  return (
    <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) propertiesController.close(); }}>
      <div className="props-modal">
        <div className="props-head">
          <span className={`props-title ${semClass('storage')}`}>PROPERTIES</span>
          <button className="icon-btn" title="Close (Esc)" onClick={() => propertiesController.close()}>
            <CloseIcon size={14} />
          </button>
        </div>

        <div className="props-body">
          {error && <div className="error-banner">{error}</div>}
          {loading && !props && <div className="muted small">Reading properties…</div>}

          {props && (
            <div className="props-grid">
              {rows.map((r) => (
                <div key={r.label} className="props-row">
                  <span className="props-label">{r.label}</span>
                  <span className="props-value" title={r.value}>{r.value}</span>
                </div>
              ))}
            </div>
          )}

          {/* Contextual preview — real content only; unsupported types say so. */}
          {props?.kind === 'file' && previewLoading && (
            <div className="props-preview muted small">Loading preview…</div>
          )}
          {preview && !previewLoading && (
            <div className="props-preview">
              {preview.previewKind === 'image' && preview.dataUrl && (
                <img className="props-preview-img" src={preview.dataUrl} alt={preview.name} />
              )}
              {preview.previewKind === 'text' && (
                <pre className="props-preview-text">{preview.text}</pre>
              )}
              {preview.previewKind === 'none' && (
                <div className="muted small">{preview.unsupportedReason ?? 'Preview unavailable.'}</div>
              )}
              {preview.truncated && <div className="muted small">Preview truncated.</div>}
            </div>
          )}

          {/* SHA-256 hash — streamed in the main process, never blocks the UI. */}
          {props?.kind === 'file' && (
            <div className="props-hash-row">
              <span className="props-label">SHA-256</span>
              {hash ? (
                <span className="props-hash" title={hash}>{hash}</span>
              ) : (
                <button
                  className="btn secondary small"
                  disabled={hashing}
                  onClick={() => void propertiesController.calculateHash()}
                >
                  {hashing ? 'Hashing…' : 'Calculate hash'}
                </button>
              )}
            </div>
          )}
        </div>

        <div className="props-actions">
          <button className="btn secondary" onClick={() => void propertiesController.copyText(path)}>
            <CopyIcon size={13} />
            Copy Path
          </button>
          {props && (
            <button className="btn secondary" onClick={() => void propertiesController.copyText(props.name)}>
              <CopyIcon size={13} />
              Copy Filename
            </button>
          )}
          <button className="btn primary" onClick={() => propertiesController.close()}>Close</button>
        </div>
      </div>
    </div>
  );
}
