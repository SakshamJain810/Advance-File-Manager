import { useExplorerStore } from '../../store/explorerStore';
import { useAgentStore } from '../../store/agentStore';
import { useDrivesStore } from '../../store/drivesStore';
import { useViewStore } from '../../store/viewStore';
import { colorForAgentStatus } from '../../../shared/colorLanguage';
import { semClass } from './tokens';
import { formatBytesShort } from './StorageBar';
import { AgentIcon } from './icons';

const ACTIVITY_STATUSES = new Set(['thinking', 'planning', 'executing', 'verifying', 'searching', 'scanning', 'analyzing']);

export function BottomHud(): React.JSX.Element {
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const agentStatus = useAgentStore((s) => s.session.status);
  const activeTool = useAgentStore((s) => s.session.activeTool);
  const drives = useDrivesStore((s) => s.drives);
  const viewMode = useViewStore((s) => s.viewMode);

  const entries = tab?.entries ?? [];
  const visible = tab?.entries.length ?? 0;
  const selected = tab?.selectedPaths.length ?? 0;
  const totalSize = entries.reduce((a, e) => (e.kind === 'file' ? a + e.size : a), 0);

  const active = ACTIVITY_STATUSES.has(agentStatus);
  const statusColor = colorForAgentStatus(agentStatus);
  const statusLabel = agentStatus === 'idle' ? 'ONLINE' : agentStatus.toUpperCase().replace(/_/g, ' ');

  return (
    <footer className="bottom-hud" aria-label="System HUD">
      <div className="hud-group">
        <span className="hud-label">FILES</span>
        <span className="hud-value">
          {visible}
          {selected > 0 ? ` · ${selected} sel` : ''}
        </span>
      </div>
      <div className="hud-group">
        <span className="hud-label">SIZE</span>
        <span className="hud-value">{formatBytesShort(totalSize)}</span>
      </div>
      <div className="hud-group">
        <span className="hud-label">VIEW</span>
        <span className="hud-value">{viewMode.toUpperCase()}</span>
      </div>

      <div className="hud-spacer" />

      <div className={`hud-group hud-agent ${semClass(statusColor)}${active ? ' active' : ''}`}>
        <AgentIcon size={13} />
        <span className="hud-label">AGENT</span>
        <span className="hud-value">{statusLabel}</span>
        {activeTool && <span className="hud-tool">{activeTool}</span>}
      </div>

      <div className="hud-spacer" />

      {drives
        .filter((d) => d.available && d.capacity !== undefined && d.used !== undefined)
        .slice(0, 3)
        .map((d) => {
          const pct = Math.round((d.used! / d.capacity!) * 100);
          return (
            <div key={d.letter} className="hud-group hud-drive" title={`${d.label} ${formatBytesShort(d.free!)} free`}>
              <span className="hud-label">{d.label}</span>
              <span className={`hud-value ${semClass(pct >= 92 ? 'danger' : pct >= 80 ? 'warning' : 'storage')}`}>{pct}%</span>
            </div>
          );
        })}

      <div className="hud-group hud-system">
        <span className="hud-label">CPU / RAM / NET</span>
        <span className="hud-value muted">N/A</span>
      </div>
    </footer>
  );
}
