import type {
  AgentContext,
  AgentPlan,
  AgentPlanStep,
  AgentRequest,
  ConfirmationStepInfo,
  RiskLevel,
  ToolDefinition,
  ToolName,
  ToolResult
} from '../../shared/agentTypes';
import { parseIntent, type ParsedIntent } from './intent';
import { aggregateRisk, needsConfirmation } from './safety';
import type { ToolRegistry } from './toolRegistry';

// ---------------------------------------------------------------------------
// Provider-neutral LLM interface.
// The Agent Orchestrator depends only on this interface. DeepSeek, Kimi,
// Ollama or any OpenAI-compatible endpoint can be added later as an
// LLMProvider implementation without touching the orchestrator.
//
// `plan()` is the key contract: a provider converts a natural-language request
// into a typed execution plan. `buildFollowUp()` lets a plan grow after an
// analysis step (eg "I found 18 duplicates" -> propose deletion).
// ---------------------------------------------------------------------------

export interface LLMGenerateOptions {
  temperature?: number;
  maxTokens?: number;
}

export interface LLMResult {
  text: string;
  provider: string;
  usage?: { promptTokens?: number; completionTokens?: number };
}

export interface PlannedResponse {
  explanation: string;
  confidence: 'high' | 'medium' | 'low';
  plan: AgentPlan;
}

export interface LLMProvider {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly kind: 'local' | 'remote';
  readonly configured: boolean;
  generate(prompt: string, opts?: LLMGenerateOptions): Promise<LLMResult>;
  plan(request: AgentRequest, context: AgentContext): Promise<PlannedResponse>;
  buildFollowUp(step: AgentPlanStep, result: ToolResult): AgentPlanStep[] | null;
}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

/**
 * Built-in local planner. Uses the deterministic intent parser — real parsing,
 * not fake AI. `configured` is true because it is always available, which keeps
 * AFM-X fully functional with no API key or network access.
 */
export class LocalHeuristicProvider implements LLMProvider {
  readonly id = 'local-heuristic';
  readonly name = 'Local Heuristic Planner';
  readonly description =
    'Deterministic rule-based planner. Always available; no API key required. Replace with a remote LLM provider for generative intent understanding.';
  readonly kind = 'local';
  readonly configured = true;

  constructor(private readonly registry: ToolRegistry) {}

  async generate(prompt: string, _opts?: LLMGenerateOptions): Promise<LLMResult> {
    return {
      text:
        'The local heuristic planner plans filesystem operations using built-in rules. ' +
        `Configure a remote LLM provider to get a generative response. (prompt: ${prompt.slice(0, 80)})`,
      provider: this.id
    };
  }

  async plan(request: AgentRequest, context: AgentContext): Promise<PlannedResponse> {
    const intent = parseIntent(request.text, context);
    const steps = this.buildSteps(intent, context);
    const tools = steps.map((s) => this.registry.get(s.tool)).filter((t): t is NonNullable<typeof t> => Boolean(t));
    const plan: AgentPlan = {
      id: nextId('plan'),
      summary: intent.explanation,
      explanation: this.explain(intent, steps),
      confidence: intent.confidence,
      steps,
      requiresConfirmation: steps.some((s) => s.requiresConfirmation),
      riskLevel: aggregateRisk(tools)
    };
    return { explanation: plan.explanation, confidence: intent.confidence, plan };
  }

  buildFollowUp(step: AgentPlanStep, result: ToolResult): AgentPlanStep[] | null {
    if (step.tool !== 'find_duplicates' || !result.ok || !result.data) return null;
    const data = result.data as { groups: { files: { path: string }[] }[] };
    if (!Array.isArray(data.groups) || data.groups.length === 0) return null;
    const paths = data.groups.flatMap((g) => g.files.map((f) => f.path));
    if (paths.length === 0) return null;

    const decision = needsConfirmation(this.toolDef('delete', 'destructive'), paths.length);
    const totalMb = Math.round((result.data as { totalSize?: number }).totalSize ?? 0) / (1024 * 1024);

    return [
      {
        id: nextId('step'),
        label: 'Delete duplicate files',
        description: `Delete ${paths.length} duplicate file(s) (≈${totalMb.toFixed(1)} MB) — requires your confirmation.`,
        tool: 'delete',
        args: { paths },
        risk: 'destructive',
        requiresConfirmation: decision.required,
        affectedPaths: paths,
        status: 'pending'
      }
    ];
  }

  // -------------------------------------------------------------------------

  /** Definition lookup with a safe read-only fallback (never reached in practice). */
  private toolDef(name: ToolName, risk: RiskLevel = 'read'): ToolDefinition {
    return this.registry.get(name) ?? { name, description: name, category: 'read', risk, argsSchema: [] };
  }

  private buildSteps(intent: ParsedIntent, context: AgentContext): AgentPlanStep[] {
    const rootDir = intent.criteria?.rootDir ?? context.currentDir ?? '';
    const step = (partial: Omit<AgentPlanStep, 'id' | 'status'>): AgentPlanStep => ({
      ...partial,
      id: nextId('step'),
      status: 'pending'
    });

    switch (intent.kind) {
      case 'search': {
        const c = intent.criteria;
        if (c?.minSize !== undefined || c?.maxSize !== undefined) {
          const decision = needsConfirmation(this.toolDef('search_by_size'), 0);
          return [
            step({
              label: 'Search files by size',
              description: c.minSize !== undefined && c.maxSize !== undefined
                ? `Find files between ${c.minSize} and ${c.maxSize} bytes.`
                : c.minSize !== undefined
                  ? `Find files larger than ${c.minSize} bytes.`
                  : `Find files smaller than ${c.maxSize} bytes.`,
              tool: 'search_by_size',
              args: { rootDir, minSize: c.minSize, maxSize: c.maxSize },
              risk: 'read',
              requiresConfirmation: decision.required,
              affectedPaths: []
            })
          ];
        }
        if (c?.minModified !== undefined || c?.maxModified !== undefined) {
          return [
            step({
              label: 'Search files by date',
              description: 'Find files modified within the requested time window.',
              tool: 'search_by_date',
              args: { rootDir, minModified: c.minModified, maxModified: c.maxModified },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
        if (c?.ext) {
          return [
            step({
              label: `Search for .${c.ext} files`,
              description: c.query ? `Find .${c.ext} files matching "${c.query}".` : `Find all .${c.ext} files.`,
              tool: 'search_by_extension',
              args: { rootDir, ext: c.ext, query: c.query },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
        return [
          step({
            label: 'Search files',
            description: c?.query ? `Find files matching "${c.query}".` : 'List files in the directory tree.',
            tool: 'search_files',
            args: { rootDir, query: c?.query ?? '' },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];
      }

      case 'find_large_files': {
        const c = intent.criteria;
        return [
          step({
            label: c?.ext ? `Find large .${c.ext} files` : 'Find large files',
            description: c?.ext
              ? `Scan for the largest .${c.ext} files (≥${((c.minSize ?? 0) / (1024 * 1024)).toFixed(0)} MB).`
              : 'Scan for the largest files in the folder.',
            tool: 'find_large_files',
            args: { rootDir, minSize: c?.minSize, ext: c?.ext },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];
      }

      case 'find_old_files': {
        const days = intent.criteria?.maxModified
          ? Math.max(1, Math.round((Date.now() - intent.criteria.maxModified) / (24 * 60 * 60 * 1000)))
          : 180;
        return [
          step({
            label: 'Find old files',
            description: `Find files not modified in ${days} days.`,
            tool: 'find_old_files',
            args: { rootDir, days },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];
      }

      case 'find_recent_files':
        return [
          step({
            label: 'Find recent files',
            description: 'Find the most recently modified files.',
            tool: 'get_recent_files',
            args: { rootDir, limit: 20 },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'find_duplicates':
        return [
          step({
            label: 'Scan for duplicates',
            description: 'Scan for duplicate files by size and content hash.',
            tool: 'find_duplicates',
            args: { rootDir },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'find_empty_folders':
        return [
          step({
            label: 'Find empty folders',
            description: 'Find folders containing no files.',
            tool: 'find_empty_folders',
            args: { rootDir },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'find_largest_folders':
        return [
          step({
            label: 'Find largest folders',
            description: 'Find the folders consuming the most space.',
            tool: 'find_largest_folders',
            args: { rootDir, limit: 10 },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'folder_stats':
        return [
          step({
            label: 'Measure folder',
            description: 'Measure the size and contents of the folder.',
            tool: 'get_folder_stats',
            args: { path: rootDir },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'disk_usage':
        return [
          step({
            label: 'Check disk usage',
            description: 'Report capacity, used and free space.',
            tool: 'get_disk_usage',
            args: { path: intent.targetPath ?? context.selectedDrive ?? undefined },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'cleanup':
        return [
          step({
            label: 'Find cleanup candidates',
            description: 'Scan for large, temp, old and empty items that are safe to clean.',
            tool: 'find_cleanup_candidates',
            args: { rootDir },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'create_folder': {
        const decision = needsConfirmation(this.toolDef('create_folder', 'low'), 1);
        return [
          step({
            label: `Create folder "${intent.targetName}"`,
            description: `Create a new folder in ${intent.targetPath}.`,
            tool: 'create_folder',
            args: { path: intent.targetPath, name: intent.targetName },
            risk: 'low',
            requiresConfirmation: decision.required,
            affectedPaths: intent.targetPath ? [intent.targetPath] : []
          })
        ];
      }

      case 'move_files': {
        const sources = context.selectedFiles ?? [];
        if (sources.length === 0) return [];
        const decision = needsConfirmation(this.toolDef('move', 'high'), sources.length);
        return [
          step({
            label: `Move ${sources.length} item(s)`,
            description: `Move ${sources.length} selected item(s) to ${intent.targetPath}.`,
            tool: 'move',
            args: { sources, destinationDir: intent.targetPath },
            risk: 'high',
            requiresConfirmation: decision.required,
            affectedPaths: sources
          })
        ];
      }

      case 'delete':
      case 'rename':
      case 'copy_files':
        // These need explicit paths/names from the user — never invented.
        return [];

      case 'clarify':
      case 'unsupported':
        return [];
    }
  }

  private explain(intent: ParsedIntent, steps: AgentPlanStep[]): string {
    if (steps.length === 0) return intent.explanation;
    if (steps.some((s) => s.requiresConfirmation)) {
      return `${intent.explanation} This plan includes a step that requires your confirmation before it runs.`;
    }
    return `${intent.explanation} ${steps.length} step(s) planned.`;
  }
}

/** Convert plan steps into the confirmation summary a future UI can render. */
export function confirmationSteps(steps: AgentPlanStep[], reasons: Map<string, string>): ConfirmationStepInfo[] {
  return steps
    .filter((s) => s.requiresConfirmation)
    .map((s) => ({
      stepId: s.id,
      label: s.label,
      tool: s.tool,
      affectedPaths: s.affectedPaths,
      reason: reasons.get(s.id) ?? `${s.tool} requires confirmation.`
    }));
}
