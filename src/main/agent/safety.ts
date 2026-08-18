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

// ---------------------------------------------------------------------------
// Protected system locations.
// Operations targeting these are refused outright (never executed, even with
// a user confirmation — deleting a drive root or the Windows folder can
// brick the machine).
// ---------------------------------------------------------------------------

const PROTECTED_SYSTEM_ROOTS: string[] = [
  '\\windows',
  '\\program files',
  '\\program files (x86)',
  '\\programdata',
  '\\$recycle.bin',
  '\\system volume information',
  '\\users\\all users',
  '\\users\\default',
  '\\users\\public',
  '\\users\\default user'
];

/** True when a path is a drive root ("C:", "C:\\", "D:"). */
export function isDriveRoot(p: string): boolean {
  return /^[a-z]:\\?$/i.test(p.trim().replace(/[\\/]+$/, ''));
}

/** True when the path is a protected system location. */
export function isProtectedSystemPath(p: string): boolean {
  // Normalize separators (C:/Windows === C:\\Windows) and strip trailing
  // slashes so every spelling of a protected path maps to the same key.
  const norm = p.trim().replace(/[\\/]+$/, '').toLowerCase().replace(/\//g, '\\');
  if (isDriveRoot(p)) return true;
  const prefix = norm.match(/^[a-z]:\\?/i)?.[0].toLowerCase() ?? '';
  const rest = norm.slice(prefix.length).replace(/^[\\/]+/, '');
  for (const root of PROTECTED_SYSTEM_ROOTS) {
    if (rest === root.slice(1) || rest.startsWith(root.slice(1) + '\\')) return true;
  }
  // Windows itself (C:\Windows\...) and boot-critical dirs.
  if (/^windows([\\/]|$)/.test(rest)) return true;
  return false;
}

/** First protected path in the list, or null when all are safe. */
export function firstProtectedPath(paths: string[]): string | null {
  for (const p of paths) {
    if (isProtectedSystemPath(p)) return p;
  }
  return null;
}

/**
 * Classify a filesystem operation's risk level. Used for plan-level coloring
 * and confirmation messaging (the actual gate stays in needsConfirmation).
 */
export function classifyOperationRisk(operation: string, affectedCount: number): RiskLevel {
  const op = operation.toLowerCase();
  if (op.includes('delete')) {
    if (affectedCount > 20) return 'critical';
    return 'high';
  }
  if (op.includes('move')) return affectedCount > 3 ? 'critical' : 'medium';
  if (op.includes('rename') || op.includes('compress')) return 'medium';
  if (op.includes('copy') || op.includes('duplicate')) return 'low';
  if (op.includes('open') || op.includes('search') || op.includes('analyze') || op.includes('scan')) return 'low';
  return 'medium';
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
    case 'critical':
      return 'Critical risk — large irreversible bulk operation; strong confirmation required.';
    case 'destructive':
      return 'Destructive — confirmation always required.';
    case 'blocked':
      return 'Blocked — the engine refuses this operation (protected system path).';
  }
}
