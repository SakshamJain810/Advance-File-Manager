import { promises as fsp } from 'node:fs';
import type {
  AgentContext,
  AgentError,
  AgentEvent,
  AgentPlan,
  AgentPlanStep,
  AgentRequest,
  AgentResponse,
  AgentSessionState,
  AgentStatus,
  CompletedAction,
  ConfirmationRequest,
  ToolName,
  ToolResult
} from '../../shared/agentTypes';
import { confirmationSteps, type LLMProvider } from './llmProvider';
import { needsConfirmation } from './safety';
import { setActiveSearchCtx, type ToolRegistry } from './toolRegistry';
import type { SearchProgress } from '../search';

// ---------------------------------------------------------------------------
// Agent Orchestrator.
//
// Owns the agent state machine, produces execution plans through the configured
// LLMProvider, executes them strictly through the ToolRegistry, gates every
// risky action behind explicit user confirmation and streams HUD events to the
// renderer. It has no Electron dependency so it is fully unit-testable.
// ---------------------------------------------------------------------------

export interface OrchestratorOptions {
  registry: ToolRegistry;
  provider: LLMProvider;
  onEvent: (event: AgentEvent) => void;
  onState: (state: AgentSessionState) => void;
  /** How long a confirmation may stay pending before it is auto-declined. */
  confirmationTimeoutMs?: number;
}

const DEFAULT_CONFIRMATION_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_RECENT_EVENTS = 60;
const MAX_RECENT_RESULTS = 20;

let eventCounter = 0;
function nextEventId(): string {
  eventCounter += 1;
  return `evt-${Date.now().toString(36)}-${eventCounter}`;
}

const VERIFIABLE_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  'delete',
  'trash',
  'move',
  'copy',
  'duplicate',
  'create_folder',
  'rename',
  'compress_zip',
  'extract_zip',
  'create_shortcut',
  'restore'
]);

/** Long-running search tools that expose progress + cooperative cancellation. */
const SEARCH_HOOK_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  'search_files',
  'search_by_extension',
  'search_by_size',
  'search_by_date',
  'search_pc'
]);

/** Tools whose empty result means "no matching files" (honest zero-match reports). */
const SEARCH_RESULT_TOOLS: ReadonlySet<ToolName> = new Set<ToolName>([
  'search_files',
  'search_by_extension',
  'search_by_size',
  'search_by_date',
  'search_pc',
  'search_content',
  'find_large_files',
  'find_old_files',
  'get_recent_files',
  'find_empty_folders',
  'find_empty_folders_pc',
  'find_largest_folders',
  'find_largest_folders_pc'
]);

export class AgentOrchestrator {
  private status: AgentStatus = 'idle';
  private currentRequestId: string | null = null;
  private currentRequestText: string | null = null;
  private activePlan: AgentPlan | null = null;
  private activeTool: ToolName | null = null;
  private recentEvents: AgentEvent[] = [];
  private recentToolResults: ToolResult[] = [];
  private pendingConfirmation: ConfirmationRequest | null = null;
  private errors: AgentError[] = [];
  private completedActions: CompletedAction[] = [];
  private running = false;
  private cancelRequested = false;
  private confirmResolver: ((approved: boolean) => void) | null = null;
  /** Shared cancellation flag for the currently running search tool traversal. */
  private activeSearchSignal: { aborted: boolean } | null = null;
  private readonly confirmationTimeoutMs: number;

  constructor(private readonly options: OrchestratorOptions) {
    this.confirmationTimeoutMs = options.confirmationTimeoutMs ?? DEFAULT_CONFIRMATION_TIMEOUT_MS;
  }

  getState(): AgentSessionState {
    return {
      status: this.status,
      currentRequestId: this.currentRequestId,
      currentRequestText: this.currentRequestText,
      activePlan: this.activePlan,
      activeTool: this.activeTool,
      recentEvents: [...this.recentEvents],
      recentToolResults: [...this.recentToolResults],
      pendingConfirmation: this.pendingConfirmation,
      errors: [...this.errors],
      completedActions: [...this.completedActions],
      updatedAt: Date.now()
    };
  }

  // -------------------------------------------------------------------------
  // Public API
  // -------------------------------------------------------------------------

  async submit(request: AgentRequest): Promise<AgentResponse> {
    if (this.running) {
      return {
        requestId: request.id,
        status: 'failed',
        message: 'An agent request is already in progress. Cancel it or wait for it to finish.',
        error: { code: 'busy', message: 'Agent is busy.', recoverable: true }
      };
    }
    this.running = true;
    this.cancelRequested = false;
    this.currentRequestId = request.id;
    this.currentRequestText = request.text;
    this.activePlan = null;
    this.activeTool = null;
    this.pendingConfirmation = null;
    this.recentEvents = [];
    this.recentToolResults = [];
    this.errors = [];
    this.emit('thinking', 'Understanding your request…');

    try {
      return await this.run(request);
    } finally {
      this.running = false;
      this.activeTool = null;
    }
  }

  /** Resolve the pending confirmation (or reject an unknown id). */
  async confirm(confirmationId: string, approved: boolean): Promise<{ ok: boolean; error?: string }> {
    if (!this.pendingConfirmation || this.pendingConfirmation.id !== confirmationId) {
      return { ok: false, error: 'No pending confirmation with that id.' };
    }
    const resolver = this.confirmResolver;
    this.confirmResolver = null;
    if (!resolver) return { ok: false, error: 'Confirmation already resolved.' };
    resolver(approved);
    return { ok: true };
  }

  /** Cancel the running request. Safe to call from any state. */
  cancel(): void {
    this.cancelRequested = true;
    // Cooperatively abort an in-flight search traversal: the tool executor
    // shares this signal object with the engine, which stops enqueueing and
    // returns partial results with cancelled=true.
    if (this.activeSearchSignal) this.activeSearchSignal.aborted = true;
    const resolver = this.confirmResolver;
    if (resolver) {
      this.confirmResolver = null;
      resolver(false);
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  private async run(request: AgentRequest): Promise<AgentResponse> {
    try {
      const context: AgentContext = request.context ?? {};
      this.emit('planning', 'Planning the steps…');
      const { plan } = await this.options.provider.plan(request, context);
      this.activePlan = plan;

      if (plan.steps.length === 0) {
        this.status = 'completed';
        this.emit('completed', plan.explanation, { planId: plan.id });
        this.pushState();
        return this.response('completed', plan.explanation, plan);
      }

      this.status = 'planning';
      this.emit('info', `Plan ready: ${plan.summary}`, { planId: plan.id });
      this.pushState();

      // Confirmation gate for the initial plan.
      const approved = await this.gateConfirmation(plan);
      if (!approved) return this.cancelledResponse(plan, true);
      if (this.cancelRequested) return this.cancelledResponse(plan);

      this.status = 'executing';
      this.emit('executing', `Executing ${plan.steps.length} step(s)…`, { planId: plan.id });
      this.pushState();

      for (const step of plan.steps) {
        if (this.cancelRequested) {
          step.status = 'cancelled';
          this.status = 'cancelled';
          this.emit('cancelled', 'Cancelled by the user.');
          this.pushState();
          return this.response('cancelled', 'Cancelled by the user.', plan);
        }
        const result = await this.executeStep(step);
        if (!result.ok) {
          // Error recovery: when the tool attached a safe suggestion (eg the
          // destination folder is missing), ask before creating it and retry
          // the step once. Never silently creates anything.
          const recovered = await this.tryRecover(step, result);
          if (recovered) {
            step.status = 'completed';
            this.completedActions.push({ label: step.label, tool: step.tool, result: step.result as ToolResult });
            this.emit('info', `Recovered after "${step.label}" — retried and completed.`, { tool: step.tool, stepId: step.id, ok: true });
            this.pushState();
            continue;
          }
          step.status = 'failed';
          this.errors.push({ code: 'step_failed', message: result.error ?? 'Step failed.', recoverable: true });
          this.status = 'failed';
          this.emit('error', result.error ?? 'A step failed.', { tool: step.tool });
          this.emit('failed', `Failed at "${step.label}". ${result.error ?? ''}`.trim(), { tool: step.tool });
          this.pushState();
          return this.response('failed', result.error ?? 'A step failed.', plan);
        }
        step.status = 'completed';
        this.completedActions.push({ label: step.label, tool: step.tool, result });

        // Allow the provider to extend the plan after an analysis step.
        const followUps = await this.options.provider.buildFollowUp(step, result);
        if (followUps && followUps.length > 0) {
          plan.steps.push(...followUps);
          plan.requiresConfirmation = plan.steps.some((s) => s.requiresConfirmation);
          this.pushState();
          const approvedFollowUp = await this.gateConfirmation(plan);
          if (!approvedFollowUp) return this.cancelledResponse(plan, true);
          if (this.cancelRequested) return this.cancelledResponse(plan);
        }
      }

      this.status = 'verifying';
      this.emit('verifying', 'Verifying the results…');
      this.pushState();
      await this.verifyPlan(plan);

      this.status = 'completed';
      const message = this.summaryMessage(plan);
      this.emit('completed', message, { planId: plan.id });
      this.pushState();
      return this.response('completed', message, plan);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected agent failure.';
      this.errors.push({ code: 'orchestrator_error', message, recoverable: true });
      this.status = 'failed';
      this.emit('error', message);
      this.emit('failed', message);
      this.pushState();
      return this.response('failed', message, this.activePlan ?? undefined);
    }
  }

  private async executeStep(step: AgentPlanStep): Promise<ToolResult> {
    step.status = 'running';
    this.activeTool = step.tool;
    // Map tool work onto the richer HUD activity event types.
    const activity = activityEventType(step.tool);
    this.emit(activity, `Running "${step.label}"…`, { tool: step.tool, stepId: step.id });
    this.pushState();
    // Long-running searches get a shared context: the tool executor forwards
    // the cancellation signal + progress callback into the traversal engine,
    // so Cancel stops the walk and the HUD shows real progress.
    const searchTool = SEARCH_HOOK_TOOLS.has(step.tool);
    let searchSignal: { aborted: boolean } | null = null;
    if (searchTool) {
      searchSignal = { aborted: false };
      this.activeSearchSignal = searchSignal;
      setActiveSearchCtx({
        signal: searchSignal,
        onProgress: (p) => this.emitSearchProgress(step, p)
      });
    }
    let result: ToolResult;
    try {
      result = await this.options.registry.execute(step.tool, step.args);
    } finally {
      if (searchTool) {
        this.activeSearchSignal = null;
        setActiveSearchCtx(null);
      }
    }
    step.result = result;
    this.recentToolResults.push(result);
    if (this.recentToolResults.length > MAX_RECENT_RESULTS) {
      this.recentToolResults = this.recentToolResults.slice(-MAX_RECENT_RESULTS);
    }
    this.emit(
      result.ok ? 'info' : 'error',
      result.ok ? `"${step.label}" completed in ${result.durationMs}ms.` : `"${step.label}" failed.`,
      { tool: step.tool, stepId: step.id, ok: result.ok }
    );
    // Honest partial-failure reporting (eg "8 moved, 2 failed") — a bulk
    // operation is never reported as fully successful when some items failed.
    if (result.ok) {
      const failed = ((result.data ?? {}) as { failed?: { path: string; error: string }[] }).failed;
      if (Array.isArray(failed) && failed.length > 0) {
        const doneCount = Array.isArray((result.data as { pasted?: unknown[] }).pasted)
          ? (result.data as { pasted: unknown[] }).pasted.length
          : 0;
        this.emit(
          'info',
          `"${step.label}": ${doneCount} succeeded, ${failed.length} failed (${failed[0].error}).`,
          { tool: step.tool, stepId: step.id, ok: true, data: { failed } }
        );
      }
    }
    return result;
  }

  /** Stream real search progress into the HUD event stream (throttled in the engine). */
  private emitSearchProgress(step: AgentPlanStep, p: SearchProgress): void {
    const percent =
      p.rootCount > 0 ? Math.min(99, Math.max(1, Math.round(((p.rootIndex + 1) / p.rootCount) * 100))) : undefined;
    this.emit('progress', `Searching… scanned ${p.scannedItems.toLocaleString()} item(s), ${p.matchesFound.toLocaleString()} match(es)`, {
      tool: step.tool,
      stepId: step.id,
      progress: percent,
      data: { scannedItems: p.scannedItems, scannedDirs: p.scannedDirs, matchesFound: p.matchesFound, currentPath: p.currentPath }
    });
  }

  /**
   * Phase 5 error recovery: gate a tool-provided recovery behind user
   * confirmation, execute it, then retry the failed step once. Returns true
   * when the retry succeeded. Never acts without approval.
   */
  private async tryRecover(step: AgentPlanStep, result: ToolResult): Promise<boolean> {
    const rec = result.recovery;
    if (!rec) return false;
    const plan = this.activePlan;
    if (!plan) return false;
    const recoveryStep: AgentPlanStep = {
      id: `recovery-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      label: rec.label,
      description: rec.description,
      tool: rec.tool,
      args: rec.args,
      risk: 'medium',
      requiresConfirmation: true,
      affectedPaths: [],
      status: 'pending'
    };
    const recoveryPlan: AgentPlan = {
      id: `recovery-${plan.id}`,
      summary: rec.label,
      explanation: rec.description,
      confidence: 'high',
      steps: [recoveryStep],
      requiresConfirmation: true,
      riskLevel: 'medium'
    };
    const approved = await this.gateConfirmation(recoveryPlan);
    if (!approved || this.cancelRequested) {
      step.result = {
        ...result,
        error: `${result.error ?? 'The step failed.'} Recovery was not approved.`
      };
      return false;
    }
    const recResult = await this.executeStep(recoveryStep);
    if (!recResult.ok) {
      step.result = {
        ...result,
        error: `${result.error ?? 'The step failed.'} Recovery also failed: ${recResult.error ?? 'unknown error'}`
      };
      return false;
    }
    // Retry the original step once with the same args.
    const retry = await this.executeStep(step);
    step.result = retry;
    return retry.ok;
  }

  /**
   * If any plan step requires confirmation, build a ConfirmationRequest, pause
   * in `awaiting_confirmation` and wait for the user. Never auto-approves.
   */
  private async gateConfirmation(plan: AgentPlan): Promise<boolean> {
    // Defense in depth: never trust the provider-stamped flag alone. Re-derive
    // the requirement from the registry + safety policy so a buggy or future
    // remote provider can never mark a destructive step as confirmation-free.
    for (const s of plan.steps) {
      if (s.requiresConfirmation) continue;
      const def = this.options.registry.get(s.tool);
      if (def && needsConfirmation(def, s.affectedPaths.length).required) {
        s.requiresConfirmation = true;
      }
    }
    const need = plan.steps.filter((s) => s.requiresConfirmation);
    if (need.length === 0) return true;

    const reasons = new Map<string, string>();
    let affectedCount = 0;
    for (const s of need) {
      const def = this.options.registry.get(s.tool);
      const decision = needsConfirmation(def ?? { name: s.tool, description: s.tool, category: 'action', risk: s.risk, argsSchema: [] }, s.affectedPaths.length);
      reasons.set(s.id, decision.reason ?? `${s.tool} requires confirmation.`);
      affectedCount += s.affectedPaths.length;
      s.status = 'awaiting_confirmation';
    }

    const request: ConfirmationRequest = {
      id: `confirm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      planId: plan.id,
      summary: plan.summary,
      steps: confirmationSteps(need, reasons),
      affectedCount,
      createdAt: Date.now()
    };
    this.pendingConfirmation = request;
    this.status = 'awaiting_confirmation';
    this.emit('awaiting_confirmation', `I found ${affectedCount} affected item(s). Waiting for your confirmation before proceeding.`, {
      confirmationId: request.id,
      data: { steps: request.steps }
    });
    this.pushState();

    const approved = await this.waitForConfirmation(request);
    this.pendingConfirmation = null;
    for (const s of need) {
      s.status = approved ? 'approved' : 'denied';
    }
    return approved;
  }

  private waitForConfirmation(request: ConfirmationRequest): Promise<boolean> {
    void request;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const resolver = (approved: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (this.confirmResolver === resolver) this.confirmResolver = null;
        resolve(approved);
      };
      const timer = setTimeout(() => resolver(false), this.confirmationTimeoutMs);
      // Keep a reference for cancel() to invoke.
      this.confirmResolver = resolver;
    });
  }

  private async verifyPlan(plan: AgentPlan): Promise<void> {
    const checks: string[] = [];
    for (const step of plan.steps) {
      if (step.status !== 'completed' || !step.result || !VERIFIABLE_TOOLS.has(step.tool)) continue;
      const data = (step.result.data ?? {}) as Record<string, unknown>;
      // delete/trash: verify the paths are gone; everything else: verify exist.
      const goneTools = step.tool === 'delete' || step.tool === 'trash';
      const restoredTo = step.tool === 'restore' ? (data.restoredTo as string | undefined) : undefined;
      const pathsToCheck: string[] = goneTools
        ? step.affectedPaths
        : [...((data.pasted as string[]) ?? []), ...((data.created as string[]) ?? []), ...(restoredTo ? [restoredTo] : [])];
      const missing: string[] = [];
      const present: string[] = [];
      for (const p of pathsToCheck) {
        try {
          await fsp.access(p);
          present.push(p);
        } catch {
          missing.push(p);
        }
      }
      // delete/trash: success = paths are gone; create/move/copy: paths exist.
      const ok = goneTools ? missing.length === pathsToCheck.length : present.length === pathsToCheck.length;
      const note = ok
        ? `${step.label}: verified (${present.length}/${pathsToCheck.length} path(s) confirmed).`
        : `${step.label}: verification found ${missing.length} unconfirmed path(s).`;
      checks.push(note);
      step.result = {
        ...step.result,
        data: { ...data, verification: { ok, checked: pathsToCheck.length, present: present.length, missing: missing.length } }
      };
    }
    if (checks.length > 0) {
      this.emit('info', checks.join(' '), { verification: true });
    }
  }

  private cancelledResponse(plan: AgentPlan, declined = false): AgentResponse {
    const message =
      declined && !this.cancelRequested
        ? 'Confirmation declined — no destructive actions were executed.'
        : 'Cancelled by the user.';
    this.status = 'cancelled';
    this.emit('cancelled', message, { planId: plan.id });
    this.pushState();
    return this.response('cancelled', message, plan);
  }

  private summaryMessage(plan: AgentPlan): string {
    const completed = plan.steps.filter((s) => s.status === 'completed');
    const done = completed.map((s) => s.label);
    const skipped = plan.steps.filter((s) => s.status === 'denied' || s.status === 'cancelled').length;
    let base = done.length > 0 ? `Completed: ${done.join('; ')}.` : 'Done.';
    if (skipped > 0) base = `${base} ${skipped} step(s) were not executed.`;

    // Honest zero-match report: a search that found nothing is NOT "completed
    // successfully" in the user's eyes — say so plainly.
    const searchSteps = completed.filter((s) => SEARCH_RESULT_TOOLS.has(s.tool));
    if (searchSteps.length > 0 && searchSteps.every((s) => hasZeroResults(s))) {
      return 'No matching files found in the searched scope.';
    }

    // Partial failures (eg "8 moved, 2 failed") are never hidden.
    let failedCount = 0;
    for (const s of completed) {
      const f = ((s.result?.data ?? {}) as { failed?: unknown[] }).failed;
      if (Array.isArray(f)) failedCount += f.length;
    }
    if (failedCount > 0) {
      base = `${base} ${failedCount} item(s) failed.`;
    }
    return base;
  }

  private response(status: AgentStatus, message: string, plan?: AgentPlan): AgentResponse {
    const res: AgentResponse = {
      requestId: this.currentRequestId ?? '',
      status,
      message,
      results: [...this.recentToolResults]
    };
    if (plan) {
      res.plan = plan;
      res.execution = {
        planId: plan.id,
        success: status === 'completed',
        stepResults: plan.steps.filter((s) => s.result).map((s) => s.result as ToolResult),
        message
      };
    }
    if (this.errors.length > 0) res.error = this.errors[this.errors.length - 1];
    return res;
  }

  private emit(type: AgentEvent['type'], message: string, extra: Partial<AgentEvent> = {}): void {
    const event: AgentEvent = {
      id: nextEventId(),
      timestamp: Date.now(),
      type,
      message,
      status: this.status,
      ...extra
    };
    this.recentEvents.push(event);
    if (this.recentEvents.length > MAX_RECENT_EVENTS) {
      this.recentEvents = this.recentEvents.slice(-MAX_RECENT_EVENTS);
    }
    this.options.onEvent(event);
  }

  private pushState(): void {
    this.options.onState(this.getState());
  }
}

/** True when a completed search step returned zero real items. */
function hasZeroResults(step: AgentPlanStep): boolean {
  const d = (step.result?.data ?? {}) as { matches?: unknown[]; files?: unknown[]; entries?: unknown[] };
  return (
    (Array.isArray(d.matches) && d.matches.length === 0) ||
    (Array.isArray(d.files) && d.files.length === 0) ||
    (Array.isArray(d.entries) && d.entries.length === 0)
  );
}

/** Maps a tool onto the HUD activity event type it represents. */
function activityEventType(tool: ToolName): AgentEvent['type'] {
  if (tool.startsWith('search')) return 'searching';
  if (
    tool === 'find_duplicates' ||
    tool === 'find_duplicates_pc' ||
    tool === 'find_large_files' ||
    tool === 'find_largest_folders' ||
    tool === 'find_largest_folders_pc' ||
    tool === 'find_old_files' ||
    tool === 'find_empty_folders' ||
    tool === 'find_empty_folders_pc' ||
    tool === 'find_cleanup_candidates' ||
    tool === 'find_cleanup_candidates_pc'
  ) {
    return 'scanning';
  }
  if (tool === 'search_pc') return 'searching';
  if (tool === 'get_folder_stats' || tool === 'get_disk_usage') return 'analyzing';
  return 'tool_execution';
}
