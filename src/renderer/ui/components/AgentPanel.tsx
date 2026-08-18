import { useEffect, useRef, useState } from 'react';
import { useAgentStore } from '../../store/agentStore';
import { useViewStore } from '../../store/viewStore';
import { useExplorerStore } from '../../store/explorerStore';
import { useSuggestionsStore } from '../../store/suggestionsStore';
import { agentController } from '../../controllers/agentController';
import { propertiesController } from '../../controllers/propertiesController';
import { shareSendToController } from '../../controllers/shareSendToController';
import { useNavigationStore } from '../../store/navigationStore';
import { explorerController } from '../../controllers/explorerController';
import { useSearchResultsStore } from '../../store/searchResultsStore';
import { searchResultsController } from '../../controllers/searchResultsController';
import { filesystemService } from '../../services/filesystemService';
import { colorForAgentStatus, colorForRisk } from '../../../shared/colorLanguage';
import { semClass } from './tokens';
import type { SemanticColorState } from '../../../shared/colorLanguage';
import { AgentIcon, CloseIcon, VisionIcon, FolderIcon, SearchIcon, GridIcon, SettingsIcon, AlertIcon, CommandIcon, FileArchiveIcon, AnalyticsIcon, CleanupIcon, SparkIcon, PinIcon, ExpandIcon, MoreIcon, ChevronDownIcon } from './icons';
import type { AgentEvent, AgentPlanStep, VisionResult } from '../../../shared/agentTypes';
import { EmptyState } from './EmptyState';
import { SuggestionRow } from './SuggestionRow';

/** Real verification note from the step result (present/missing paths). */
function verificationNote(step: AgentPlanStep): string {
  const data = (step.result?.data ?? {}) as Record<string, unknown>;
  const v = data.verification as { ok?: boolean; checked?: number; present?: number; missing?: number } | undefined;
  if (!v) return '';
  return v.ok
    ? ` · verified ${v.present}/${v.checked}`
    : ` · verify: ${v.missing ?? 0} unconfirmed`;
}

// ---------------------------------------------------------------------------
// Smart Collections: virtual, dynamic collections backed by REAL agent queries.
// Clicking one runs the corresponding agent request against the current scope
// — nothing is copied or moved; results are path references in the workspace.
// ---------------------------------------------------------------------------
const SMART_COLLECTIONS: { label: string; prompt: string; icon: React.JSX.Element }[] = [
  { label: 'Large Files', prompt: 'Find the largest files here', icon: <FolderIcon size={13} /> },
  { label: 'Duplicates', prompt: 'Find duplicate files', icon: <FolderIcon size={13} /> },
  { label: 'Recently Modified', prompt: 'Find recently modified files', icon: <FolderIcon size={13} /> },
  { label: 'Old Files', prompt: 'Find old files not modified in 180 days', icon: <FolderIcon size={13} /> },
  { label: 'Videos', prompt: 'Find videos', icon: <FolderIcon size={13} /> },
  { label: 'Documents', prompt: 'Find documents', icon: <FolderIcon size={13} /> },
  { label: 'Archives', prompt: 'Find archive files', icon: <FolderIcon size={13} /> },
  { label: 'Potential Cleanup', prompt: 'Find what can safely be cleaned here', icon: <FolderIcon size={13} /> }
];

const EVENT_LABEL: Record<AgentEvent['type'], string> = {
  agent_online: 'ONLINE',
  thinking: 'THINKING',
  planning: 'PLANNING',
  searching: 'SEARCHING',
  scanning: 'SCANNING',
  analyzing: 'ANALYZING',
  tool_execution: 'TOOL',
  awaiting_confirmation: 'CONFIRMATION',
  executing: 'EXECUTING',
  verifying: 'VERIFYING',
  completed: 'COMPLETED',
  failed: 'FAILED',
  cancelled: 'CANCELLED',
  progress: 'PROGRESS',
  info: 'INFO',
  error: 'ERROR'
};

export function AgentPanel(): React.JSX.Element | null {
  const session = useAgentStore((s) => s.session);
  const agentPanelOpen = useViewStore((s) => s.agentPanelOpen);
  const agentFocusTick = useViewStore((s) => s.agentFocusTick);
  const suggestions = useSuggestionsStore((s) => s.suggestions);
  const suggestionsLoading = useSuggestionsStore((s) => s.loading);
  const [input, setInput] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const [vision, setVision] = useState<VisionResult | null>(null);
  // Copilot header chrome — presentation state only (no store changes).
  const [pinned, setPinned] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  // Final natural-language response + VIEW RESULTS (real result workspace).
  // NOTE: these store subscriptions MUST stay above the early return below —
  // calling hooks conditionally (after `return null`) breaks React's rules of
  // hooks and unmounts the entire app on toggle, blanking the Explorer.
  const lastSummary = useSearchResultsStore((s) => s.lastSummary);
  const hasCollection = useSearchResultsStore((s) => s.collection !== null);
  const resultsShowing = useSearchResultsStore((s) => s.isShowing);
  const collectionScope = useSearchResultsStore((s) => (s.collection ? s.collection.scope : null));
  // Context-aware actions use the REAL active Explorer tab selection.
  const tab = useExplorerStore((s) => s.tabs.find((t) => t.id === s.activeTabId));

  useEffect(() => {
    if (agentFocusTick > 0) inputRef.current?.focus();
  }, [agentFocusTick]);

  // Honest vision state from the main process — never fabricated.
  useEffect(() => {
    void filesystemService.agentVisionStatus().then((res) => {
      if (res.ok && res.data) setVision(res.data);
    });
  }, []);

  if (!agentPanelOpen) return null;

  const status = session.status;
  const statusColor = colorForAgentStatus(status);
  const statusLabel = status === 'idle' ? 'ONLINE' : status.toUpperCase().replace(/_/g, ' ');
  // Real scope of the current/previous request, shown while the agent works.
  // Derives from the result collection, falling back to the active plan's
  // real root path (or "This PC" for whole-PC scans) — never fabricated.
  let scopeLabel: string | null = collectionScope;
  if (!scopeLabel) {
    for (const s of session.activePlan?.steps ?? []) {
      const root = (s.args.rootDir as string | undefined) ?? (s.args.path as string | undefined);
      if (root) {
        scopeLabel = root;
        break;
      }
      if (s.tool.endsWith('_pc') || s.tool === 'search_pc') {
        scopeLabel = 'This PC';
        break;
      }
    }
  }
  // Indeterminate execution state — honest: exact percentages are only shown
  // when real progress events arrive (never faked).
  const working = status === 'planning' || status === 'executing' || status === 'verifying';

  function submit(): void {
    const text = input.trim();
    if (!text) return;
    setInput('');
    void agentController.submit(text);
  }

  const events = session.recentEvents;
  const planSteps: AgentPlanStep[] = session.activePlan?.steps ?? [];
  const selectedPaths = tab?.selectedPaths ?? [];
  const selectedZip = selectedPaths.find((p) => /\.zip$/i.test(p));

  return (
    <aside className={`agent-panel${expanded ? ' expanded' : ''}`} aria-label="AI Agent panel">
      {/* Copilot header */}
      <div className="agent-panel-header">
        <div className="agent-title">
          <span className={`agent-logo ${semClass('ai')}`}><SparkIcon size={15} /></span>
          <div>
            <div className="agent-name">AFM-X COPILOT</div>
            <div className="agent-sub">FILE AGENT</div>
            <div className={`agent-status ${semClass(statusColor)}`}>
              <span className="status-dot" />
              {statusLabel}
            </div>
          </div>
        </div>
        <div className="agent-header-actions">
          <button
            className={`icon-btn${pinned ? ' pinned' : ''}`}
            title={pinned ? 'Copilot pinned' : 'Pin Copilot panel'}
            aria-pressed={pinned}
            onClick={() => setPinned(!pinned)}
          >
            <PinIcon size={14} />
          </button>
          <button
            className={`icon-btn${expanded ? ' active' : ''}`}
            title={expanded ? 'Collapse Copilot panel' : 'Expand Copilot panel'}
            aria-pressed={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            <ExpandIcon size={14} />
          </button>
          <div className="agent-more-wrap">
            <button className={`icon-btn${moreOpen ? ' active' : ''}`} title="More options" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              <MoreIcon size={14} />
            </button>
            {moreOpen && (
              <div className="agent-more-popover" onMouseLeave={() => setMoreOpen(false)}>
                <button
                  className="agent-more-option"
                  disabled={!hasCollection}
                  title={hasCollection ? 'Open the Agent Search Results workspace' : 'No results yet'}
                  onClick={() => {
                    setMoreOpen(false);
                    searchResultsController.open();
                    useNavigationStore.getState().setRoute('explorer');
                  }}
                >
                  <GridIcon size={13} />
                  Agent Results
                </button>
                <button
                  className="agent-more-option"
                  onClick={() => {
                    setMoreOpen(false);
                    useNavigationStore.getState().setRoute('settings');
                  }}
                >
                  <SettingsIcon size={13} />
                  Configure AI Vision
                </button>
                <button
                  className="agent-more-option"
                  onClick={() => {
                    setMoreOpen(false);
                    useViewStore.getState().setAgentPanelOpen(false);
                  }}
                >
                  <CloseIcon size={13} />
                  Close Copilot
                </button>
              </div>
            )}
          </div>
          <button className="icon-btn" title="Close agent panel" onClick={() => useViewStore.getState().setAgentPanelOpen(false)}>
            <CloseIcon size={14} />
          </button>
        </div>
      </div>

      {/* Copilot hero — large identity area (presentational only, real brand) */}
      <div className="agent-hero">
        <span className="agent-hero-emblem" aria-hidden="true">
          <SparkIcon size={44} />
        </span>
        <span className="agent-hero-title">Hello! I'm AFM-X Copilot</span>
        <span className="agent-hero-sub">How can I help you today?</span>
      </div>

      {/* Natural-language input */}
      <div className="agent-input-row">
        <SparkIcon size={14} className="agent-input-spark" />
        <input
          ref={inputRef}
          className="agent-input"
          placeholder="Ask Copilot anything…"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
          }}
          aria-label="Ask File Agent"
        />
        <button className="agent-send btn primary" onClick={submit} disabled={!input.trim()} title="Send to agent">
          <AgentIcon size={15} />
        </button>
      </div>

      {/* Independently scrollable body — the Explorer never scrolls with it. */}
      <div className="agent-panel-scroll">
      {/* Context-aware actions — real existing functionality only */}
      <ContextActions
        selectedPaths={selectedPaths}
        selectedZip={selectedZip}
        canOpenProperties={selectedPaths.length > 0}
        onAgent={(text) => void agentController.submit(text)}
        onProperties={() => {
          if (selectedPaths.length > 0) propertiesController.open(selectedPaths[0]);
        }}
        onShare={() => {
          if (selectedPaths.length === 0) return;
          const kinds = selectedPaths
            .map((p) => tab?.entries.find((e) => e.path === p)?.kind)
            .filter((k): k is 'file' | 'directory' => k !== undefined);
          void shareSendToController.open(selectedPaths, kinds);
        }}
        onExtractZip={() => {
          if (selectedZip) void explorerController.extractZipEntry(selectedZip);
        }}
      />

      {/* Goal + scope + risk — real request text and plan data, never invented */}
      {session.currentRequestText && (
        <div className="agent-goal-row" title={session.currentRequestText}>
          <CommandIcon size={11} />
          <span className="agent-scope-label">GOAL</span>
          <span className="agent-goal-value">{session.currentRequestText}</span>
        </div>
      )}
      {scopeLabel && (
        <div className="agent-scope-row" title={scopeLabel}>
          <FolderIcon size={11} />
          <span className="agent-scope-label">SCOPE</span>
          <span className="agent-scope-value">{scopeLabel}</span>
        </div>
      )}
      {session.activePlan?.riskLevel && (
        <div className="agent-scope-row" title="Plan risk level from the real risk engine">
          <AlertIcon size={11} />
          <span className="agent-scope-label">RISK</span>
          <span className={`status-tag ${semClass(colorForRisk(session.activePlan.riskLevel))}`}>
            {session.activePlan.riskLevel.toUpperCase()}
          </span>
        </div>
      )}
      {working && (
        <div className="agent-progress" role="progressbar" aria-label="Agent working">
          <div className="agent-progress-bar" />
        </div>
      )}

      {/* Vision state — honest, provider-neutral */}
      <div className="agent-vision-row">
        <VisionIcon size={12} />
        <span>AI Vision</span>
        <span className={`status-tag ${semClass(vision?.configured ? 'success' : 'normal')}`}>
          {vision === null
            ? 'Checking…'
            : vision.configured
              ? 'Ready'
              : vision.status === 'error'
                ? 'Error'
                : 'Not configured'}
        </span>
        {!vision?.configured && (
          <button
            className="mini-btn"
            title="Open Settings to configure a vision provider"
            onClick={() => useNavigationStore.getState().setRoute('settings')}
          >
            <SettingsIcon size={11} />
            Configure
          </button>
        )}
      </div>

      {/* Smart Collections — virtual collections running real queries */}
      <div className="agent-section-label">Collections</div>
      <div className="smart-collections">
        {SMART_COLLECTIONS.map((c) => (
          <button
            key={c.label}
            className="collection-chip"
            title={`Run: ${c.prompt}`}
            onClick={() => {
              void agentController.submit(c.prompt);
            }}
          >
            <span className={`collection-chip-icon ${semClass('ai')}`}>{c.icon}</span>
            <span>{c.label}</span>
          </button>
        ))}
      </div>

      {/* Suggestions (real intelligence) */}
      <div className="agent-section-label">Suggestions</div>
      <div className="agent-suggestions">
        {suggestionsLoading && suggestions.length === 0 && (
          <EmptyState title="Scanning this folder…" hint="Building suggestions from real data." tone="executing" />
        )}
        {!suggestionsLoading && suggestions.length === 0 && (
          <EmptyState
            icon={<FolderIcon size={20} />}
            title="No suggestions yet"
            hint="Open a folder to scan for duplicates, large files and activity."
          />
        )}
        {suggestions.map((s) => (
          <SuggestionRow key={s.id} s={s} />
        ))}
      </div>

      {/* Active plan */}
      {planSteps.length > 0 && (
        <>
          <div className="agent-section-label">Plan</div>
          <div className="agent-plan">
            {planSteps.map((step) => (
              <div key={step.id} className={`plan-step ${semClass(stepStatusColor(step.status))}`}>
                <span className={`plan-step-dot ${semClass(stepStatusColor(step.status))}`} />
                <span className="plan-step-body">
                  <span className="plan-step-label">{step.label}</span>
                  <span className="plan-step-meta">
                    {step.tool}
                    {step.requiresConfirmation ? ' · confirmation' : ''}
                    {step.result?.ok ? ` · ok (${step.result.durationMs}ms)` : ''}
                    {verificationNote(step)}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Event stream */}
      <div className="agent-section-label">Activity</div>
      <div className={`agent-events${session.status === 'executing' || session.status === 'thinking' || session.status === 'verifying' ? ' pulsing' : ''}`}>
        {events.length === 0 && (
          <EmptyState
            icon={<SearchIcon size={18} />}
            title="Agent is idle"
            hint="Ask the agent to search, analyze or organize files."
          />
        )}
        {events.slice(-40).map((e) => (
          <div key={e.id} className={`agent-event ${semClass(eventColor(e.type))}`}>
            <span className="agent-event-badge">{EVENT_LABEL[e.type] ?? e.type.toUpperCase()}</span>
            <div className="agent-event-body">
              <span className="agent-event-msg">{e.message}</span>
              {e.tool && <span className="agent-event-tool">{e.tool}</span>}
            </div>
          </div>
        ))}
      </div>

      {/* Final response — concise natural-language result + VIEW RESULTS */}
      {lastSummary && (
        <div className="agent-final-response">
          <div className={`agent-final-badge ${semClass('success')}`}>
            <span className="status-dot" />
            RESULT
          </div>
          <div className="agent-final-text">{lastSummary}</div>
          {hasCollection && (
            <button
              className="btn primary view-results-btn"
              onClick={() => {
                searchResultsController.open();
                useNavigationStore.getState().setRoute('explorer');
              }}
              disabled={resultsShowing}
              title="Open the Agent Search Results workspace"
            >
              <GridIcon size={13} />
              {resultsShowing ? 'Showing results' : 'View Results'}
            </button>
          )}
        </div>
      )}
      </div>
    </aside>
  );
}

function ContextActions({
  selectedPaths,
  selectedZip,
  canOpenProperties,
  onAgent,
  onProperties,
  onShare,
  onExtractZip
}: {
  selectedPaths: string[];
  selectedZip: string | undefined;
  canOpenProperties: boolean;
  onAgent(text: string): void;
  onProperties(): void;
  onShare(): void;
  onExtractZip(): void;
}): React.JSX.Element {
  const actions: { icon: React.JSX.Element; title: string; desc: string; onClick(): void; disabled?: boolean; disabledTitle?: string }[] = [
    {
      icon: <AnalyticsIcon size={14} />,
      title: 'Summarize this folder',
      desc: 'Overview of the current folder',
      onClick: () => onAgent('Summarize this folder')
    },
    {
      icon: <SearchIcon size={14} />,
      title: 'Find large files',
      desc: 'Largest files in the current scope',
      onClick: () => onAgent('Find the largest files here')
    },
    {
      icon: <FolderIcon size={14} />,
      title: 'Find duplicates',
      desc: 'Duplicate files in the current scope',
      onClick: () => onAgent('Find duplicate files')
    },
    {
      icon: <CleanupIcon size={14} />,
      title: 'Cleanup candidates',
      desc: 'What can safely be cleaned here',
      onClick: () => onAgent('Find what can safely be cleaned here')
    },
    {
      icon: <FileArchiveIcon size={14} />,
      title: 'Extract archive',
      desc: 'Extract the selected .zip file',
      onClick: onExtractZip,
      disabled: !selectedZip,
      disabledTitle: 'Select a .zip file to extract it'
    },
    {
      icon: <SparkIcon size={14} />,
      title: 'Properties',
      desc: 'Details of the selected item',
      onClick: onProperties,
      disabled: !canOpenProperties,
      disabledTitle: 'Select an item to view its properties'
    },
    {
      icon: <GridIcon size={14} />,
      title: 'Share / Send To',
      desc: 'Windows destinations for the selection',
      onClick: onShare,
      disabled: selectedPaths.length === 0,
      disabledTitle: 'Select items to share'
    }
  ];

  return (
    <>
      <div className="agent-section-label">Quick actions</div>
      <div className="context-actions">
        {actions.map((a) => (
          <button
            key={a.title}
            className="context-action"
            onClick={a.onClick}
            disabled={a.disabled}
            title={a.disabled ? a.disabledTitle : a.title}
          >
            <span className={`context-action-icon ${semClass('ai')}`}>{a.icon}</span>
            <span className="context-action-body">
              <span className="context-action-title">{a.title}</span>
              <span className="context-action-desc">{a.desc}</span>
            </span>
            <span className="context-action-chevron"><ChevronDownIcon size={12} /></span>
          </button>
        ))}
      </div>
    </>
  );
}

function stepStatusColor(status: AgentPlanStep['status']): SemanticColorState {
  switch (status) {
    case 'completed':
      return 'success';
    case 'failed':
      return 'error';
    case 'running':
    case 'awaiting_confirmation':
      return 'warning';
    case 'denied':
    case 'cancelled':
    case 'skipped':
      return 'normal';
    default:
      return 'normal';
  }
}

function eventColor(type: AgentEvent['type']): SemanticColorState {
  switch (type) {
    case 'completed':
      return 'success';
    case 'failed':
    case 'error':
      return 'error';
    case 'awaiting_confirmation':
      return 'warning';
    case 'thinking':
    case 'planning':
    case 'searching':
    case 'scanning':
    case 'analyzing':
    case 'executing':
    case 'verifying':
    case 'tool_execution':
      return 'executing';
    case 'cancelled':
      return 'normal';
    default:
      return 'ai';
  }
}
