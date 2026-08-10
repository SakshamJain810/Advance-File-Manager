import { useEffect, useRef, useState } from 'react';
import { useAgentStore } from '../../store/agentStore';
import { useViewStore } from '../../store/viewStore';
import { useSuggestionsStore, type AgentSuggestion } from '../../store/suggestionsStore';
import { agentController } from '../../controllers/agentController';
import { useNavigationStore } from '../../store/navigationStore';
import { explorerController } from '../../controllers/explorerController';
import { useSearchResultsStore } from '../../store/searchResultsStore';
import { searchResultsController } from '../../controllers/searchResultsController';
import { colorForAgentStatus } from '../../../shared/colorLanguage';
import { semClass } from './tokens';
import type { SemanticColorState } from '../../../shared/colorLanguage';
import { AgentIcon, CloseIcon, VisionIcon, FolderIcon, SearchIcon, GridIcon } from './icons';
import type { AgentEvent, AgentPlanStep } from '../../../shared/agentTypes';
import { EmptyState } from './EmptyState';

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

function SuggestionRow({ s }: { s: AgentSuggestion }): React.JSX.Element {
  function run(): void {
    if (s.action.kind === 'navigate') {
      useNavigationStore.getState().setRoute('explorer');
      void explorerController.openDirectory(s.action.path);
    } else if (s.action.kind === 'select') {
      useNavigationStore.getState().setRoute('explorer');
      void explorerController.openDirectory(s.action.path.replace(/[\\/][^\\/]*$/, ''));
      explorerController.selectSingle(s.action.path);
    } else if (s.action.kind === 'agent') {
      void agentController.submit(s.action.text);
    } else if (s.action.kind === 'route') {
      useNavigationStore.getState().setRoute(s.action.route as never);
    }
  }

  return (
    <button className={`suggestion-row ${semClass(s.tone)}`} onClick={run} title={s.detail}>
      <span className="suggestion-tone" />
      <span className="suggestion-body">
        <span className="suggestion-title">{s.title}</span>
        <span className="suggestion-detail">{s.detail}</span>
      </span>
    </button>
  );
}

export function AgentPanel(): React.JSX.Element | null {
  const session = useAgentStore((s) => s.session);
  const agentPanelOpen = useViewStore((s) => s.agentPanelOpen);
  const agentFocusTick = useViewStore((s) => s.agentFocusTick);
  const suggestions = useSuggestionsStore((s) => s.suggestions);
  const suggestionsLoading = useSuggestionsStore((s) => s.loading);
  const [input, setInput] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (agentFocusTick > 0) inputRef.current?.focus();
  }, [agentFocusTick]);

  if (!agentPanelOpen) return null;

  const status = session.status;
  const statusColor = colorForAgentStatus(status);
  const statusLabel = status === 'idle' ? 'ONLINE' : status.toUpperCase().replace(/_/g, ' ');

  function submit(): void {
    const text = input.trim();
    if (!text) return;
    setInput('');
    void agentController.submit(text);
  }

  const events = session.recentEvents;
  const planSteps: AgentPlanStep[] = session.activePlan?.steps ?? [];

  // Final natural-language response + VIEW RESULTS (real result workspace).
  const lastSummary = useSearchResultsStore((s) => s.lastSummary);
  const hasCollection = useSearchResultsStore((s) => s.collection !== null);
  const resultsShowing = useSearchResultsStore((s) => s.isShowing);

  return (
    <aside className="agent-panel" aria-label="AI Agent panel">
      <div className="agent-panel-header">
        <div className="agent-title">
          <span className={`agent-logo ${semClass('ai')}`}><AgentIcon size={16} /></span>
          <div>
            <div className="agent-name">FILE AGENT</div>
            <div className={`agent-status ${semClass(statusColor)}`}>
              <span className="status-dot" />
              {statusLabel}
            </div>
          </div>
        </div>
        <button className="icon-btn" title="Close agent panel" onClick={() => useViewStore.getState().setAgentPanelOpen(false)}>
          <CloseIcon size={14} />
        </button>
      </div>

      {/* Vision state — honest, provider-neutral */}
      <div className="agent-vision-row">
        <VisionIcon size={12} />
        <span>AI Vision</span>
        <span className="status-tag">Provider not configured</span>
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

      {/* Chat input */}
      <div className="agent-input-row">
        <input
          ref={inputRef}
          className="agent-input"
          placeholder="Ask File Agent anything…"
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
    </aside>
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
