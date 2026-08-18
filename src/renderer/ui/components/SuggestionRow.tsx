import { useNavigationStore } from '../../store/navigationStore';
import { explorerController } from '../../controllers/explorerController';
import { agentController } from '../../controllers/agentController';
import type { AgentSuggestion } from '../../store/suggestionsStore';
import { semClass } from './tokens';

/**
 * One actionable suggestion card. Clicking runs the REAL action the suggestion
 * engine attached (navigate / select / agent request / route). Suggestions are
 * derived from real scan data in the main process — never invented findings.
 */
export function SuggestionRow({ s, compact = false }: { s: AgentSuggestion; compact?: boolean }): React.JSX.Element {
  function run(): void {
    if (s.action.kind === 'navigate') {
      useNavigationStore.getState().setRoute('explorer');
      void explorerController.openDirectory(s.action.path);
    } else if (s.action.kind === 'select') {
      useNavigationStore.getState().setRoute('explorer');
      void explorerController.openDirectory(s.action.path.replace(/[\\/][^\\/]*$/, ''));
      explorerController.selectSingle(s.action.path);
    } else if (s.action.kind === 'agent') {
      // Route through the agent controller so the request text + focus behave
      // identically to a typed command (busy guard, memory, results workspace).
      void agentController.submit(s.action.text);
    } else if (s.action.kind === 'route') {
      useNavigationStore.getState().setRoute(s.action.route as never);
    }
  }

  return (
    <button className={`suggestion-row${compact ? ' compact' : ''} ${semClass(s.tone)}`} onClick={run} title={s.detail}>
      <span className="suggestion-tone" />
      <span className="suggestion-body">
        <span className="suggestion-title">{s.title}</span>
        <span className="suggestion-detail">{s.detail}</span>
      </span>
    </button>
  );
}
