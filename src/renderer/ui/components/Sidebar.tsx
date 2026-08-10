import { explorerController } from '../../controllers/explorerController';
import { useNavigationStore, type RouteId } from '../../store/navigationStore';
import { useDrivesStore } from '../../store/drivesStore';
import { useViewStore } from '../../store/viewStore';
import { useToastStore } from '../../store/toastStore';
import { useSearchStore } from '../../store/searchStore';
import { useAgentStore } from '../../store/agentStore';
import { agentController } from '../../controllers/agentController';
import { searchController } from '../../controllers/searchController';
import { formatBytes } from '../../../shared/agentTypes';
import { StorageBar, formatBytesShort } from './StorageBar';
import {
  AnalyticsIcon,
  AutomationIcon,
  CleanupIcon,
  DriveIcon,
  FolderIcon,
  HomeIcon,
  AgentIcon,
  RecentIcon,
  SearchIcon,
  SettingsIcon,
  TrashIcon,
  VaultIcon,
  VisionIcon
} from './icons';
import { semClass } from './tokens';
import { colorForAgentStatus } from '../../../shared/colorLanguage';

interface SidebarProps {
  collapsed: boolean;
}

export function Sidebar({ collapsed }: SidebarProps): React.JSX.Element {
  const route = useNavigationStore((s) => s.route);
  const setRoute = useNavigationStore((s) => s.setRoute);
  const drives = useDrivesStore((s) => s.drives);
  const homeDir = useViewStore((s) => s.homeDir);
  const requestAgentFocus = useViewStore((s) => s.requestAgentFocus);
  const agentStatus = useAgentStore((s) => s.session.status);
  const pushToast = useToastStore((s) => s.push);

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

  function notYet(): void {
    pushToast('info', 'Automations', 'Automations arrive in a future phase.', 3000);
  }

  const mainItems: { label: string; icon: React.JSX.Element; onClick: () => void; title: string }[] = [
    { label: 'Home', icon: <HomeIcon size={15} />, onClick: goHome, title: 'Home directory' }
  ];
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
    { label: 'Automations', icon: <AutomationIcon size={15} />, onClick: notYet, active: false }
  ];

  if (collapsed) {
    return (
      <nav className="sidebar collapsed" aria-label="Sidebar (collapsed)">
        <button className="icon-btn sidebar-rail" title="Home" onClick={goHome}>
          <HomeIcon size={16} />
        </button>
        <button className="icon-btn sidebar-rail" title="This PC" onClick={() => setRoute('thispc')}>
          <VaultIcon size={16} />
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

  return (
    <nav className="sidebar" aria-label="Sidebar">
      {/* MAIN */}
      <div className="sidebar-section-label">Main</div>
      <button
        className={`sidebar-item${route === 'thispc' ? ' active' : ''}`}
        onClick={() => setRoute('thispc')}
        title="This PC — all drives"
      >
        <span className="sidebar-item-icon"><VaultIcon size={15} /></span>
        <span className="sidebar-item-label">This PC</span>
      </button>
      {mainItems.map((i) => (
        <button key={i.label} className="sidebar-item" onClick={i.onClick} title={i.title}>
          <span className="sidebar-item-icon">{i.icon}</span>
          <span className="sidebar-item-label">{i.label}</span>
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
      <button className="sidebar-item" onClick={() => navigate('C:\\$Recycle.Bin')} title="Recycle Bin">
        <span className="sidebar-item-icon"><TrashIcon size={15} /></span>
        <span className="sidebar-item-label">Trash</span>
      </button>

      {/* STORAGE */}
      <div className="sidebar-section-label">Storage</div>
      {drives.length === 0 && <div className="sidebar-hint">Scanning drives…</div>}
      {drives
        .filter((d) => d.available)
        .map((d) => (
          <button
            key={d.letter}
            className="sidebar-item drive-item"
            onClick={() => navigate(d.path)}
            title={d.free !== undefined ? `${d.label} · ${formatBytes(d.free)} free` : d.label}
          >
            <span className={`sidebar-item-icon ${semClass('storage')}`}>
              <DriveIcon size={15} />
            </span>
            <span className="sidebar-item-main">
              <span className="sidebar-item-label">{d.label}</span>
              {d.capacity !== undefined && d.used !== undefined && (
                <span className="drive-usage-text">
                  {formatBytesShort(d.used)} / {formatBytesShort(d.capacity)}
                </span>
              )}
              {d.capacity !== undefined && d.used !== undefined && (
                <StorageBar percent={d.used / d.capacity} size="sm" />
              )}
            </span>
          </button>
        ))}

      {/* AI TOOLS */}
      <div className="sidebar-section-label">AI Tools</div>
      {aiTools.map((t) => (
        <button key={t.label} className={`sidebar-item${t.active ? ' active' : ''}`} onClick={t.onClick}>
          <span className={`sidebar-item-icon${t.label === 'AI File Assistant' ? ` ${semClass('ai')}` : ''}`}>{t.icon}</span>
          <span className="sidebar-item-label">{t.label}</span>
        </button>
      ))}

      {/* SYSTEM */}
      <div className="sidebar-section-label">System</div>
      <button className={`sidebar-item${route === 'settings' ? ' active' : ''}`} onClick={() => setRoute('settings')}>
        <span className="sidebar-item-icon"><SettingsIcon size={15} /></span>
        <span className="sidebar-item-label">Settings</span>
      </button>

      {/* Footer: vision + agent status (honest states) */}
      <div className="sidebar-footer">
        <div className="sidebar-status-row" title="AI Vision provider status">
          <VisionIcon size={12} />
          <span>AI Vision</span>
          <span className="status-tag">Not configured</span>
        </div>
        <div className={`sidebar-status-row ${semClass(colorForAgentStatus(agentStatus))}`} title="Agent status">
          <span className="status-dot" />
          <span>Agent</span>
          <span className="status-tag">{agentStatus.toUpperCase()}</span>
        </div>
      </div>
    </nav>
  );

  function goHomeSub(folder: string): void {
    if (!homeDir) return;
    navigate(`${homeDir}\\${folder}`);
  }
}
