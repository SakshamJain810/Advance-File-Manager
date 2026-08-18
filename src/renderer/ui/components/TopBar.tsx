import { useEffect, useRef, useState } from 'react';
import { explorerController } from '../../controllers/explorerController';
import { useNavigationStore } from '../../store/navigationStore';
import { useExplorerStore } from '../../store/explorerStore';
import { useViewStore } from '../../store/viewStore';
import { useSearchStore } from '../../store/searchStore';
import { searchController } from '../../controllers/searchController';
import { useSearchResultsStore } from '../../store/searchResultsStore';
import {
  AgentIcon,
  BackIcon,
  ForwardIcon,
  GridIcon,
  ListIcon,
  RefreshIcon,
  SearchIcon,
  UpIcon,
  CommandIcon
} from './icons';
import { Breadcrumbs } from './Breadcrumbs';
import { semClass } from './tokens';

export function TopBar(): React.JSX.Element {
  const route = useNavigationStore((s) => s.route);
  const setRoute = useNavigationStore((s) => s.setRoute);
  const activeTab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));
  const viewMode = useViewStore((s) => s.viewMode);
  const setViewMode = useViewStore((s) => s.setViewMode);
  const agentPanelOpen = useViewStore((s) => s.agentPanelOpen);
  const toggleAgentPanel = useViewStore((s) => s.toggleAgentPanel);
  const sidebarCollapsed = useViewStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useViewStore((s) => s.toggleSidebar);
  const [searchText, setSearchText] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const agentStatus = useNavigationStore((s) => s.route);
  const resultsShowing = useSearchResultsStore((s) => s.isShowing);
  const resultsCollection = useSearchResultsStore((s) => s.collection);

  const isExplorer = route === 'explorer' || route === 'thispc';

  // Ctrl+K focuses the global search from anywhere (standard file-manager parity).
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function runGlobalSearch(): void {
    const q = searchText.trim();
    if (!q) return;
    useSearchStore.getState().setQuery(q);
    setRoute('search');
    void searchController.runSearch();
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          className="icon-btn"
          title={sidebarCollapsed ? 'Show sidebar' : 'Hide sidebar'}
          onClick={toggleSidebar}
        >
          <CommandIcon size={16} />
        </button>
        <div className="brand">
          <span className="brand-name">AFM-X</span>
          <span className="brand-sub">ADVANCED FILE MANAGER</span>
        </div>

        {isExplorer && (
          <div className="topbar-nav" role="group" aria-label="Navigation">
            <button className="icon-btn" title="Back (Alt+Left)" disabled={!activeTab || activeTab.back.length === 0} onClick={() => void explorerController.goBack()}>
              <BackIcon size={16} />
            </button>
            <button className="icon-btn" title="Forward (Alt+Right)" disabled={!activeTab || activeTab.forward.length === 0} onClick={() => void explorerController.goForward()}>
              <ForwardIcon size={16} />
            </button>
            <button className="icon-btn" title="Up (Backspace)" disabled={!activeTab} onClick={() => void explorerController.goUp()}>
              <UpIcon size={16} />
            </button>
            <button className="icon-btn" title="Refresh (F5)" disabled={!activeTab || activeTab.loading} onClick={() => void explorerController.refresh()}>
              <RefreshIcon size={16} />
            </button>
          </div>
        )}

        {isExplorer && activeTab && (
          <div className="topbar-breadcrumb">
            {resultsShowing && resultsCollection ? (
              <div className="results-breadcrumb">
                <span className="results-crumb afm">AFM-X</span>
                <span className="results-crumb-sep">›</span>
                <span className={`results-crumb ${semClass('ai')}`}>Agent Results</span>
                <span className="results-crumb-sep">›</span>
                <span className="results-crumb last" title={resultsCollection.query}>
                  {resultsCollection.title}
                </span>
              </div>
            ) : (
              <Breadcrumbs dir={activeTab.currentDir} />
            )}
          </div>
        )}
      </div>

      <div className="topbar-right">
        <div className="global-search">
          <SearchIcon size={14} />
          <input
            ref={searchRef}
            className="global-search-input"
            placeholder="Search files, folders, content…"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') runGlobalSearch();
              if (e.key === 'Escape') setSearchText('');
            }}
            aria-label="Global file search"
          />
          <kbd className="search-hint">Ctrl+K</kbd>
        </div>
        <button
          className={`icon-btn ai-search-btn${route === 'search' ? ' active' : ''}`}
          title="Smart Search"
          onClick={() => {
            setRoute('search');
            searchRef.current?.focus();
          }}
        >
          <AgentIcon size={16} />
        </button>
        {isExplorer && (
          <div className="topbar-view" role="group" aria-label="View mode">
            <button className={`icon-btn${viewMode === 'grid' ? ' active' : ''}`} title="Grid view" onClick={() => setViewMode('grid')}>
              <GridIcon size={16} />
            </button>
            <button className={`icon-btn${viewMode === 'list' ? ' active' : ''}`} title="List view" onClick={() => setViewMode('list')}>
              <ListIcon size={16} />
            </button>
          </div>
        )}
        <button
          className={`icon-btn agent-toggle${agentPanelOpen ? ' active' : ''}${agentStatus === 'explorer' ? '' : ''}`}
          title={agentPanelOpen ? 'Hide AI agent panel' : 'Show AI agent panel'}
          onClick={toggleAgentPanel}
        >
          <AgentIcon size={16} />
        </button>
      </div>
    </header>
  );
}
