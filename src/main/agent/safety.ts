import type { RiskLevel, ToolDefinition, ToolName } from '../../shared/agentTypes';

// ---------------------------------------------------------------------------
// Safe agent execution.
//
// The agent NEVER executes a destructive/bulk action without explicit user
// confirmation. Confirmation is a runtime gate owned by the orchestrator — an
// LLM response (now or later) is never treated as authorization.
// ---------------------------------------------------------------------------

/** Hard gate: these tools always require confirmation, no exceptions. */
const ALWAYS_CONFIRM: ReadonlySet<ToolName> = new Set<ToolName>(['delete']);

/** Bulk thresholds: above this many affected paths confirmation is required. */
const BULK_THRESHOLDS: Partial<Record<ToolName, number>> = {
  move: 3,
  copy: 10,
  rename: 10,
  duplicate: 10
};

export interface ConfirmationDecision {
  required: boolean;
  reason: string | null;
}

export function riskForTool(tool: ToolDefinition): RiskLevel {
  return tool.risk;
}

/**
 * Decide whether a specific tool invocation requires user confirmation.
 * `affectedCount` is the number of paths the call will touch (0 when unknown).
 */
export function needsConfirmation(tool: ToolDefinition, affectedCount: number): ConfirmationDecision {
  if (ALWAYS_CONFIRM.has(tool.name)) {
    return { required: true, reason: `${tool.name} is destructive and irreversible.` };
  }
  // Tools with an explicit bulk threshold (move/copy/rename/duplicate) are
  // gated by count alone — a small move is fine, a bulk one is not.
  const threshold = BULK_THRESHOLDS[tool.name];
  if (threshold !== undefined) {
    if (affectedCount > threshold) {
      return {
        required: true,
        reason: `Bulk ${tool.name} operation affecting ${affectedCount} items (threshold ${threshold}).`
      };
    }
    return { required: false, reason: null };
  }
  // Fallback for high/destructive tools without a specific threshold.
  if (tool.risk === 'high' || tool.risk === 'destructive') {
    return { required: true, reason: `${tool.name} is a high-risk operation.` };
  }
  return { required: false, reason: null };
}

/** Aggregate risk across a set of tools — used for plan-level coloring. */
export function aggregateRisk(tools: ToolDefinition[]): RiskLevel {
  const order: RiskLevel[] = ['read', 'low', 'medium', 'high', 'destructive'];
  let worst: RiskLevel = 'read';
  for (const t of tools) {
    if (order.indexOf(t.risk) > order.indexOf(worst)) worst = t.risk;
  }
  return worst;
}

/** Human-readable description of a risk level. */
export function riskDescription(risk: RiskLevel): string {
  switch (risk) {
    case 'read':
      return 'Read-only — safe to run automatically.';
    case 'low':
      return 'Low risk — run automatically.';
    case 'medium':
      return 'Medium risk — confirmation required for bulk operations.';
    case 'high':
      return 'High risk — confirmation required.';
    case 'destructive':
      return 'Destructive — confirmation always required.';
  }
}
