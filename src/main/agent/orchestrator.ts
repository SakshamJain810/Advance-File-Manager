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
import type { ToolRegistry } from './toolRegistry';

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
  'move',
  'copy',
  'duplicate',
  'create_folder',
  'rename'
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
        const followUps = this.options.provider.buildFollowUp(step, result);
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
    const result = await this.options.registry.execute(step.tool, step.args);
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
    return result;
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
      const pathsToCheck: string[] =
        step.tool === 'delete'
          ? step.affectedPaths
          : [...((data.pasted as string[]) ?? []), ...((data.created as string[]) ?? [])];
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
      // delete: success = paths are gone; create/move/copy: success = paths exist.
      const ok = step.tool === 'delete' ? missing.length === pathsToCheck.length : present.length === pathsToCheck.length;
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
    const done = plan.steps.filter((s) => s.status === 'completed').map((s) => s.label);
    const skipped = plan.steps.filter((s) => s.status === 'denied' || s.status === 'cancelled').length;
    const base = done.length > 0 ? `Completed: ${done.join('; ')}.` : 'Done.';
    return skipped > 0 ? `${base} ${skipped} step(s) were not executed.` : base;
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

/** Maps a tool onto the HUD activity event type it represents. */
function activityEventType(tool: ToolName): AgentEvent['type'] {
  if (tool.startsWith('search')) return 'searching';
  if (
    tool === 'find_duplicates' ||
    tool === 'find_large_files' ||
    tool === 'find_largest_folders' ||
    tool === 'find_old_files' ||
    tool === 'find_empty_folders' ||
    tool === 'find_cleanup_candidates'
  ) {
    return 'scanning';
  }
  if (tool === 'get_folder_stats' || tool === 'get_disk_usage') return 'analyzing';
  return 'tool_execution';
}
