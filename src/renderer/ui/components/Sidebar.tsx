import { explorerController } from '../../controllers/explorerController';
import { useNavigationStore, type RouteId } from '../../store/navigationStore';
import { useDrivesStore } from '../../store/drivesStore';
import { useViewStore } from '../../store/viewStore';
import { useSearchStore } from '../../store/searchStore';
import { useAgentStore } from '../../store/agentStore';
import { useSystemMetricsStore } from '../../store/systemMetricsStore';
import { useActivityStore, type ActivityKind } from '../../store/activityStore';
import { useSuggestionsStore } from '../../store/suggestionsStore';
import { useAIProviderStore } from '../../store/aiProviderStore';
import { useOneDriveStore } from '../../store/oneDriveStore';
import { visionAvailabilityFrom, visionAvailabilityLabel } from '../../../shared/providerTypes';
import { agentController } from '../../controllers/agentController';
import { searchController } from '../../controllers/searchController';
import { formatBytes } from '../../../shared/agentTypes';
import { formatThroughput, formatGigabytes } from '../../../shared/systemMetrics';
import { StorageBar, formatBytesShort } from './StorageBar';
import { Sparkline } from './Sparkline';
import { SuggestionRow } from './SuggestionRow';
import {
  AnalyticsIcon,
  AutomationIcon,
  CleanupIcon,
  MemoryIcon,
  DriveIcon,
  OneDriveIcon,
  FolderIcon,
  HomeIcon,
  AgentIcon,
  RecentIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  TrashIcon,
  VaultIcon,
  VisionIcon,
  CpuIcon,
  GpuIcon,
  NetworkIcon,
  SparkIcon,
  ChevronDownIcon
} from './icons';
import { semClass } from './tokens';
import { colorForAgentStatus } from '../../../shared/colorLanguage';

interface SidebarProps {
  collapsed: boolean;
}

const ACTIVITY_ICONS: Record<ActivityKind, React.JSX.Element> = {
  files: <DriveIcon size={12} />,
  agent: <AgentIcon size={12} />,
  search: <SearchIcon size={12} />,
  automation: <AutomationIcon size={12} />
};

/** "10:24 AM" style timestamp from a real event time. */
function timeLabel(ts: number): string {
  const d = new Date(ts);
  let h = d.getHours();
  const m = d.getMinutes().toString().padStart(2, '0');
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${m} ${ap}`;
}

export function Sidebar({ collapsed }: SidebarProps): React.JSX.Element {
  const route = useNavigationStore((s) => s.route);
  const setRoute = useNavigationStore((s) => s.setRoute);
  const drives = useDrivesStore((s) => s.drives);
  const homeDir = useViewStore((s) => s.homeDir);
  const requestAgentFocus = useViewStore((s) => s.requestAgentFocus);
  const agentStatus = useAgentStore((s) => s.session.status);
  const metrics = useSystemMetricsStore((s) => s.metrics);
  const history = useSystemMetricsStore((s) => s.history);
  const activities = useActivityStore((s) => s.activities);
  const suggestions = useSuggestionsStore((s) => s.suggestions);
  const suggestionsLoading = useSuggestionsStore((s) => s.loading);
  // REAL AI provider status — drives the honest Vision state in the footer.
  // All consumers (Settings, Copilot, Sidebar) derive from this same status,
  // so they can never disagree once it is loaded.
  const aiStatus = useAIProviderStore((s) => s.status);
  const aiLoaded = useAIProviderStore((s) => s.loaded);
  const vision = visionAvailabilityFrom(aiStatus);
  const visionLabel = visionAvailabilityLabel(vision);
  // While the status is still loading, an honest "Checking…" — never a false
  // "Not configured" from a not-yet-loaded state. "Ready" when configured.
  const visionShort = !aiStatus ? (aiLoaded ? 'Unavailable' : 'Checking…') : vision === 'available' ? 'Ready' : visionLabel.label;
  // REAL OneDrive root(s) — only shown when actually discovered on this PC.
  const oneDriveRoots = useOneDriveStore((s) => s.roots);

  function navigate(path: string): void {
    setRoute('explorer');
    void explorerController.openDirectory(path);
  }

  function goHome(): void {
    if (homeDir) navigate(homeDir);
  }

  function openAgentAssistant(): void {
    requestAgentFocus();
  }

  function openSmartSearch(): void {
    if (useSearchStore.getState().query) {
      void searchController.runSearch();
    }
    setRoute('search');
  }

  function runRecentScan(): void {
    requestAgentFocus();
    void agentController.submit('Show recently modified files');
  }

  const homeFolders: { label: string; folder: string }[] = [
    { label: 'Desktop', folder: 'Desktop' },
    { label: 'Documents', folder: 'Documents' },
    { label: 'Downloads', folder: 'Downloads' },
    { label: 'Pictures', folder: 'Pictures' },
    { label: 'Videos', folder: 'Videos' },
    { label: 'Music', folder: 'Music' }
  ];
  const aiTools: { label: string; icon: React.JSX.Element; onClick: () => void; active: boolean }[] = [
    { label: 'AI File Assistant', icon: <AgentIcon size={15} />, onClick: openAgentAssistant, active: false },
    { label: 'Smart Search', icon: <SearchIcon size={15} />, onClick: openSmartSearch, active: route === 'search' },
    { label: 'Recent Files', icon: <RecentIcon size={15} />, onClick: runRecentScan, active: false },
    { label: 'Analytics', icon: <AnalyticsIcon size={15} />, onClick: () => setRoute('analytics'), active: route === 'analytics' },
    { label: 'Cleanup', icon: <CleanupIcon size={15} />, onClick: () => setRoute('cleanup'), active: route === 'cleanup' },
    { label: 'File Memory', icon: <MemoryIcon size={15} />, onClick: () => setRoute('memory'), active: route === 'memory' },
    { label: 'Automations', icon: <AutomationIcon size={15} />, onClick: () => setRoute('automation'), active: route === 'automation' },
    { label: 'Storage', icon: <DriveIcon size={15} />, onClick: () => setRoute('storage'), active: route === 'storage' },
    { label: 'Secure Vault', icon: <VaultIcon size={15} />, onClick: () => setRoute('vault'), active: route === 'vault' }
  ];

  if (collapsed) {
    return (
      <nav className="sidebar collapsed" aria-label="Sidebar (collapsed)">
        <button className="icon-btn sidebar-rail" title="Home" onClick={goHome}>
          <HomeIcon size={16} />
        </button>
        <button className="icon-btn sidebar-rail" title="Dashboard" onClick={() => setRoute('dashboard')}>
          <SparkIcon size={16} />
        </button>
        <button className="icon-btn sidebar-rail" title="This PC" onClick={() => setRoute('thispc')}>
          <DriveIcon size={16} />
        </button>
        {drives
          .filter((d) => d.available)
          .slice(0, 4)
          .map((d) => (
            <button key={d.letter} className="icon-btn sidebar-rail" title={`Open ${d.label}`} onClick={() => navigate(d.path)}>
              <DriveIcon size={16} />
            </button>
          ))}
        <div className="sidebar-rail-spacer" />
        <button className="icon-btn sidebar-rail" title="AI File Assistant" onClick={openAgentAssistant}>
          <AgentIcon size={16} />
        </button>
        <button className="icon-btn sidebar-rail" title="Settings" onClick={() => setRoute('settings' as RouteId)}>
          <SettingsIcon size={16} />
        </button>
      </nav>
    );
  }

  const drivesWithUsage = drives.filter((d) => d.available && d.capacity !== undefined && d.used !== undefined);
  const cpu = metrics?.cpu.percent ?? null;
  const mem = metrics?.memory ?? null;
  const gpu = metrics?.gpu.percent ?? null;
  const net = metrics?.network;

  return (
    <nav className="sidebar" aria-label="Sidebar">
      {/* Brand */}
      <div className="sidebar-brand">
        <span className="sidebar-logo" aria-hidden="true">
          <SparkIcon size={17} />
        </span>
        <span className="sidebar-brand-text">
          <span className="sidebar-brand-name">AFM-X</span>
          <span className="sidebar-brand-sub">AI FILE MANAGER</span>
        </span>
      </div>

      {/* AI Overview — opens the existing Agent workflow */}
      <button className="ai-overview-card" onClick={openAgentAssistant} title="Open the AI file assistant">
        <span className={`ai-overview-icon ${semClass('ai')}`}><AgentIcon size={14} /></span>
        <span className="ai-overview-body">
          <span className="ai-overview-label">AI Overview</span>
          <span className="ai-overview-sub">AGENT · SEARCH · AUTOMATION</span>
        </span>
        <ChevronDownIcon size={13} className="ai-overview-chevron" />
      </button>

      <div className="sidebar-scroll">
        {/* MAIN */}
        <div className="sidebar-section-label">Main</div>
        <button
          className={`sidebar-item${route === 'dashboard' ? ' active' : ''}`}
          onClick={() => setRoute('dashboard')}
          title="Storage Health dashboard — real drive usage, trend and quick actions"
        >
          <span className="sidebar-item-icon"><SparkIcon size={15} /></span>
          <span className="sidebar-item-label">Dashboard</span>
        </button>
        <button
          className={`sidebar-item${route === 'thispc' ? ' active' : ''}`}
          onClick={() => setRoute('thispc')}
          title="This PC — all drives"
        >
          <span className="sidebar-item-icon"><DriveIcon size={15} /></span>
          <span className="sidebar-item-label">This PC</span>
        </button>
        <button className="sidebar-item" onClick={goHome} title="Home directory">
          <span className="sidebar-item-icon"><HomeIcon size={15} /></span>
          <span className="sidebar-item-label">Home</span>
        </button>
        {/* OneDrive — real discovered roots only (never a hardcoded user path) */}
        {oneDriveRoots.map((root) => (
          <button
            key={root.path}
            className="sidebar-item"
            onClick={() => navigate(root.path)}
            title={`${root.name} — ${root.path}`}
          >
            <span className="sidebar-item-icon"><OneDriveIcon size={15} /></span>
            <span className="sidebar-item-label">{root.name}</span>
          </button>
        ))}
        {homeFolders.map((h) => (
          <button key={h.label} className="sidebar-item" onClick={() => goHomeSub(h.folder)} title={h.folder}>
            <span className="sidebar-item-icon"><FolderIcon size={15} /></span>
            <span className="sidebar-item-label">{h.label}</span>
          </button>
        ))}
        <button className="sidebar-item" onClick={() => navigate('C:\\Program Files')} title="C:\\Program Files">
          <span className="sidebar-item-icon"><FolderIcon size={15} /></span>
          <span className="sidebar-item-label">Applications</span>
        </button>
        <button
          className={`sidebar-item${route === 'recyclebin' ? ' active' : ''}`}
          onClick={() => setRoute('recyclebin')}
          title="Recycle Bin — view and restore deleted items"
        >
          <span className="sidebar-item-icon"><TrashIcon size={15} /></span>
          <span className="sidebar-item-label">Trash</span>
        </button>
        <button
          className={`sidebar-item${route === 'favorites' ? ' active' : ''}`}
          onClick={() => setRoute('favorites')}
          title="Favorites — pinned folders"
        >
          <span className="sidebar-item-icon"><StarIcon size={15} /></span>
          <span className="sidebar-item-label">Favorites</span>
        </button>

        {/* Storage Health — real drives only */}
        <div className="sidebar-section-label">Storage Health</div>
        <div className="sidebar-card">
          {drives.length === 0 && <div className="sidebar-hint">Scanning drives…</div>}
          {drivesWithUsage.length === 0 && drives.length > 0 && (
            <div className="sidebar-hint">No capacity data yet.</div>
          )}
          {drivesWithUsage.map((d) => {
            const pct = (d.used! / d.capacity!) * 100;
            return (
              <button
                key={d.letter}
                className="storage-health-row"
                onClick={() => navigate(d.path)}
                title={`${d.label} · ${formatBytes(d.free!)} free · open ${d.label}`}
              >
                <span className="storage-health-head">
                  <span className="storage-health-label">{d.label}</span>
                  <span className={`storage-health-pct ${semClass(pct >= 92 ? 'danger' : pct >= 80 ? 'warning' : 'storage')}`}>
                    {Math.round(pct)}% {pct >= 92 ? 'full' : 'used'}
                  </span>
                </span>
                <StorageBar percent={d.used! / d.capacity!} size="sm" />
                <span className="storage-health-sub">
                  {formatBytesShort(d.free!)} free · {formatBytesShort(d.used!)} used
                </span>
              </button>
            );
          })}
        </div>

        {/* System Status — real metrics (N/A shown honestly) */}
        <div className="sidebar-section-label">System Status</div>
        <div className="sidebar-card sys-status-card">
          <SystemRow
            icon={<CpuIcon size={12} />}
            label="CPU"
            value={cpu === null ? 'N/A' : `${cpu}%`}
            spark={history.cpu}
            tone={cpu !== null && cpu >= 90 ? 'danger' : cpu !== null && cpu >= 75 ? 'warning' : cpu === null ? 'normal' : 'success'}
            title="Real CPU utilization"
          />
          <SystemRow
            icon={<MemoryIcon size={12} />}
            label="RAM"
            value={mem ? `${mem.percent}% · ${formatGigabytes(mem.usedBytes)}/${formatGigabytes(mem.totalBytes)} GB` : 'N/A'}
            spark={history.mem}
            tone={mem ? (mem.percent >= 90 ? 'danger' : mem.percent >= 75 ? 'warning' : 'success') : 'normal'}
            title="Real memory usage"
          />
          <SystemRow
            icon={<GpuIcon size={12} />}
            label="GPU"
            value={gpu === null ? 'N/A' : `${gpu}%`}
            spark={history.gpu}
            tone={gpu === null ? 'normal' : 'ai'}
            title="GPU utilization (only when reliable telemetry exists)"
          />
          <SystemRow
            icon={<NetworkIcon size={12} />}
            label="NET"
            value={
              !net
                ? '…'
                : net.state === 'offline'
                  ? 'OFFLINE'
                  : net.rxBytesPerSec === null || net.txBytesPerSec === null
                    ? 'CONNECTED'
                    : `↓ ${formatThroughput(net.rxBytesPerSec)} ↑ ${formatThroughput(net.txBytesPerSec)}`
            }
            spark={history.net}
            tone={net?.state === 'online' ? 'success' : 'normal'}
            title="Real network state and throughput"
          />
        </div>

        {/* Recent Activities — real session events only */}
        <div className="sidebar-section-label">Recent Activities</div>
        <div className="sidebar-card activity-card">
          {activities.length === 0 && (
            <div className="sidebar-hint">
              No activity yet — file operations, agent runs and searches will appear here.
            </div>
          )}
          {activities.slice(0, 6).map((a) => (
            <div key={a.id} className={`activity-row ${semClass(a.tone)}`} title={a.detail}>
              <span className="activity-icon">{ACTIVITY_ICONS[a.kind]}</span>
              <span className="activity-body">
                <span className="activity-label">{a.label}</span>
                {a.detail && <span className="activity-detail">{a.detail}</span>}
              </span>
              <span className="activity-time">{timeLabel(a.time)}</span>
            </div>
          ))}
        </div>

        {/* Smart Suggestions — real scan results, actionable */}
        <div className="sidebar-section-label">Smart Suggestions</div>
        <div className="sidebar-card suggestion-card">
          {suggestionsLoading && suggestions.length === 0 && <div className="sidebar-hint">Scanning this folder…</div>}
          {!suggestionsLoading && suggestions.length === 0 && (
            <div className="sidebar-hint">No suggestions yet — open a folder to scan.</div>
          )}
          {suggestions.slice(0, 4).map((s) => (
            <SuggestionRow key={s.id} s={s} compact />
          ))}
        </div>

        {/* More tools — compact chips (keeps every real feature reachable
            without turning the sidebar into a long navigation rail) */}
        <div className="sidebar-section-label">More</div>
        <div className="sidebar-chip-row">
          {aiTools.map((t) => (
            <button key={t.label} className={`sidebar-chip${t.active ? ' active' : ''}`} onClick={t.onClick} title={t.label}>
              <span className={`sidebar-chip-icon${t.label === 'AI File Assistant' ? ` ${semClass('ai')}` : ''}`}>{t.icon}</span>
              <span>{t.label}</span>
            </button>
          ))}
          <button className={`sidebar-chip${route === 'settings' ? ' active' : ''}`} onClick={() => setRoute('settings')} title="Settings">
            <span className="sidebar-chip-icon"><SettingsIcon size={13} /></span>
            <span>Settings</span>
          </button>
        </div>

        {/* Footer: vision + agent status (honest states from real provider data) */}
        <div className="sidebar-footer">
          <div
            className={`sidebar-status-row ${semClass(vision === 'available' ? 'success' : vision === 'unavailable' ? 'danger' : vision === 'text_only' ? 'warning' : 'normal')}`}
            title={`AI Vision provider status — ${aiStatus ? visionLabel.detail : 'Loading the configured AI provider…'}`}
          >
            <VisionIcon size={12} />
            <span>AI Vision</span>
            <span className="status-tag">{visionShort}</span>
          </div>
          <div className={`sidebar-status-row ${semClass(colorForAgentStatus(agentStatus))}`} title="Agent status">
            <span className="status-dot" />
            <span>Agent</span>
            <span className="status-tag">{agentStatus.toUpperCase()}</span>
          </div>
        </div>
      </div>

      {/* New Task — prominent bottom action, opens the Agent workflow */}
      <button className="new-task-btn" onClick={openAgentAssistant} title="Start a new agent task">
        <PlusGlyph />
        <span>New Task</span>
        <ChevronDownIcon size={13} className="new-task-chevron" />
      </button>
    </nav>
  );

  function goHomeSub(folder: string): void {
    if (!homeDir) return;
    navigate(`${homeDir}\\${folder}`);
  }
}

function PlusGlyph(): React.JSX.Element {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function SystemRow({
  icon,
  label,
  value,
  spark,
  tone,
  title
}: {
  icon: React.JSX.Element;
  label: string;
  value: string;
  spark: number[];
  tone: 'normal' | 'success' | 'warning' | 'danger' | 'ai';
  title: string;
}): React.JSX.Element {
  return (
    <div className={`sys-row ${semClass(tone)}`} title={title}>
      <span className="sys-row-icon">{icon}</span>
      <span className="sys-row-label">{label}</span>
      <span className="sys-row-value">{value}</span>
      <span className="sys-row-spark"><Sparkline values={spark} width={40} height={14} /></span>
    </div>
  );
}
