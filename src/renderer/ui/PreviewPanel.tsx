import { useEffect } from 'react';
import { usePreviewStore } from '../store/previewStore';
import { useSettingsStore } from '../store/settingsStore';
import { previewController } from '../controllers/previewController';
import { eventBus } from '../core/eventBus';

function formatSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  return `${(size / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function PreviewPanel(): React.JSX.Element | null {
  const showPreview = useSettingsStore((s) => s.settings?.showPreviewPanel ?? true);
  const preview = usePreviewStore((s) => s.preview);
  const loading = usePreviewStore((s) => s.loading);
  const error = usePreviewStore((s) => s.error);

  useEffect(() => {
    const off = eventBus.on('SelectionChanged', () => {
      void previewController.loadForSelection();
    });
    const off2 = eventBus.on('DirectoryLoaded', () => {
      void previewController.loadForSelection();
    });
    return () => {
      off();
      off2();
    };
  }, []);

  if (!showPreview) return null;

  return (
    <aside className="preview-panel">
      <div className="preview-header">Preview</div>
      {loading && <div className="preview-body muted">Loading…</div>}
      {error && <div className="preview-body error">{error}</div>}
      {!loading && !error && preview && (
        <div className="preview-body">
          <div className="preview-name">{preview.name}</div>
          <div className="preview-meta">
            <div>
              <span className="k">Type:</span> <span>{preview.kind}</span>
            </div>
            <div>
              <span className="k">Size:</span> <span>{formatSize(preview.size)}</span>
            </div>
            <div>
              <span className="k">Modified:</span> <span>{new Date(preview.modified).toLocaleString()}</span>
            </div>
            <div className="preview-path">
              <span className="k">Path:</span> <span>{preview.path}</span>
            </div>
          </div>
          {preview.previewKind === 'image' && preview.dataUrl && (
            <img className="preview-image" src={preview.dataUrl} alt={preview.name} />
          )}
          {preview.previewKind === 'text' && (
            <pre className="preview-text">
              {preview.text}
              {preview.truncated && '\n… (truncated)'}
            </pre>
          )}
          {preview.previewKind === 'none' && (
            <div className="preview-body muted">
              {preview.unsupportedReason ?? 'No preview available.'}
            </div>
          )}
        </div>
      )}
      {!loading && !error && !preview && <div className="preview-body muted">Select an item to preview.</div>}
    </aside>
  );
}
