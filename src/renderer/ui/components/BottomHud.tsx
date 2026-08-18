import { useExplorerStore } from '../../store/explorerStore';
import { useAgentStore } from '../../store/agentStore';
import { useDrivesStore } from '../../store/drivesStore';
import { useSystemMetricsStore } from '../../store/systemMetricsStore';
import { colorForAgentStatus, type SemanticColorState } from '../../../shared/colorLanguage';
import { formatGigabytes, formatThroughput, type NetworkMetric } from '../../../shared/systemMetrics';
import { semClass } from './tokens';
import { formatBytesShort } from './StorageBar';
import { Sparkline } from './Sparkline';
import { AgentIcon, CpuIcon, GpuIcon, MemoryIcon, NetworkIcon } from './icons';

const ACTIVITY_STATUSES = new Set(['thinking', 'planning', 'executing', 'verifying', 'searching', 'scanning', 'analyzing']);

/** Honest load color for CPU/RAM percentages. */
function loadColor(percent: number | null | undefined): SemanticColorState {
  if (percent === null || percent === undefined) return 'normal';
  if (percent >= 90) return 'danger';
  if (percent >= 75) return 'warning';
  return 'safe';
}

function netLabel(network: NetworkMetric | undefined): string {
  if (!network) return '…';
  if (network.state === 'offline') return 'OFFLINE';
  if (network.rxBytesPerSec === null || network.txBytesPerSec === null) return 'CONNECTED';
  return `↓ ${formatThroughput(network.rxBytesPerSec)} ↑ ${formatThroughput(network.txBytesPerSec)}`;
}

export function BottomHud(): React.JSX.Element {
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const agentStatus = useAgentStore((s) => s.session.status);
  const activeTool = useAgentStore((s) => s.session.activeTool);
  const drives = useDrivesStore((s) => s.drives);
  const metrics = useSystemMetricsStore((s) => s.metrics);
  const history = useSystemMetricsStore((s) => s.history);

  const entries = tab?.entries ?? [];
  const visible = tab?.entries.length ?? 0;
  const selected = tab?.selectedPaths.length ?? 0;
  const totalSize = entries.reduce((a, e) => (e.kind === 'file' ? a + e.size : a), 0);

  const active = ACTIVITY_STATUSES.has(agentStatus);
  const statusColor = colorForAgentStatus(agentStatus);
  const statusLabel = agentStatus === 'idle' ? 'ONLINE' : agentStatus.toUpperCase().replace(/_/g, ' ');

  const cpu = metrics?.cpu.percent ?? null;
  const mem = metrics?.memory ?? null;
  const gpu = metrics?.gpu.percent ?? null;
  const net = metrics?.network;

  return (
    <footer className="bottom-hud" aria-label="System HUD">
      <div className="hud-brand">
        <span className="hud-brand-name">AFM-X</span>
        <span className="hud-brand-sub">FILE MANAGER</span>
      </div>

      <div className="hud-group hud-seg">
        <span className="hud-label">FILES</span>
        <span className="hud-value">
          {visible}
          {selected > 0 ? ` · ${selected} sel` : ''}
        </span>
      </div>
      <div className="hud-group hud-seg">
        <span className="hud-label">SIZE</span>
        <span className="hud-value">{formatBytesShort(totalSize)}</span>
      </div>

      <div className="hud-spacer" />

      {/* Real system metrics — every value comes from the main-process monitor */}
      <div className={`hud-group hud-metric ${semClass(loadColor(cpu))}`} title="Real CPU utilization">
        <CpuIcon size={11} />
        <span className="hud-label">CPU</span>
        <span className="hud-value">{cpu === null ? 'N/A' : `${cpu}%`}</span>
        <span className="hud-spark"><Sparkline values={history.cpu} width={46} height={16} /></span>
      </div>
      <div className={`hud-group hud-metric ${semClass(loadColor(mem?.percent ?? null))}`} title="Real memory usage">
        <MemoryIcon size={11} />
        <span className="hud-label">RAM</span>
        <span className="hud-value">
          {mem ? `${mem.percent}% · ${formatGigabytes(mem.usedBytes)}/${formatGigabytes(mem.totalBytes)} GB` : 'N/A'}
        </span>
        <span className="hud-spark"><Sparkline values={history.mem} width={46} height={16} /></span>
      </div>
      <div className={`hud-group hud-metric ${semClass(gpu === null ? 'normal' : 'ai')}`} title="GPU utilization (only when reliable telemetry is available)">
        <GpuIcon size={11} />
        <span className="hud-label">GPU</span>
        <span className="hud-value">{gpu === null ? 'N/A' : `${gpu}%`}</span>
        <span className="hud-spark"><Sparkline values={history.gpu} width={46} height={16} /></span>
      </div>
      <div
        className={`hud-group hud-metric ${semClass(net?.state === 'online' ? 'success' : 'normal')}`}
        title="Real network state and throughput"
      >
        <NetworkIcon size={11} />
        <span className="hud-label">NET</span>
        <span className="hud-value">{netLabel(net)}</span>
        <span className="hud-spark"><Sparkline values={history.net} width={46} height={16} /></span>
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
          const pct = (d.used! / d.capacity!) * 100;
          return (
            <div key={d.letter} className="hud-group hud-drive" title={`${d.label} ${formatBytesShort(d.free!)} free · ${Math.round(pct)}% used`}>
              <span className="hud-label">{d.label}</span>
              <span className={`hud-value ${semClass(pct >= 92 ? 'danger' : pct >= 80 ? 'warning' : 'storage')}`}>{Math.round(pct)}%</span>
              <span className={`hud-drive-bar ${semClass(pct >= 92 ? 'danger' : pct >= 80 ? 'warning' : 'storage')}`}>
                <span className="hud-drive-fill" style={{ width: `${Math.max(4, Math.min(100, pct))}%` }} />
              </span>
            </div>
          );
        })}
    </footer>
  );
}
