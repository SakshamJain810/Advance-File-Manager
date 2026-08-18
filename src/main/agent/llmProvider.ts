import { promises as fsp } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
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
import type { FileEntry } from '../../shared/types';
import { categoryForExtension } from '../../shared/fileCategories';
import { mergeFollowUp, parseIntent, type FindAndActAction, type ParsedIntent } from './intent';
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
  /**
   * Propose follow-up steps on a completed step's results (eg propose moving
   * search results, or a cleanup plan). May be async (organize checks whether
   * real category destinations exist).
   */
  buildFollowUp(step: AgentPlanStep, result: ToolResult): Promise<AgentPlanStep[] | null> | AgentPlanStep[] | null;
}

let idCounter = 0;
function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

/** Category key → home subfolder used by the organize workflow. */
const ORGANIZE_DEST: Record<string, string> = {
  image: 'Pictures',
  video: 'Videos',
  audio: 'Music',
  document: 'Documents',
  spreadsheet: 'Documents',
  presentation: 'Documents',
  archive: 'Archives'
};

/** Pull the real item list out of a search/analysis tool result (matches/files/entries/candidates). */
function pickEntryList(data: unknown): unknown[] {
  const d = data as { matches?: unknown; files?: unknown; entries?: unknown; candidates?: unknown } | null;
  const list = Array.isArray(d?.matches) ? d.matches : Array.isArray(d?.files) ? d.files : Array.isArray(d?.entries) ? d.entries : Array.isArray(d?.candidates) ? d.candidates : [];
  return list;
}

/** Map a compound action onto the tool that executes it. */
function toolForAction(type: FindAndActAction['type']): ToolName {
  switch (type) {
    case 'move':
      return 'move';
    case 'copy':
      return 'copy';
    case 'trash':
      return 'trash';
    case 'permanent_delete':
      return 'delete';
    case 'compress':
      return 'compress_zip';
  }
}

function riskForAction(type: FindAndActAction['type']): RiskLevel {
  switch (type) {
    case 'move':
      return 'high';
    case 'copy':
      return 'medium';
    case 'trash':
      return 'high';
    case 'permanent_delete':
      return 'destructive';
    case 'compress':
      return 'medium';
  }
}

function followUpLabel(action: FindAndActAction): string {
  switch (action.type) {
    case 'move':
      return `Move matching files to ${action.destination ?? 'the destination'}`;
    case 'copy':
      return `Copy matching files to ${action.destination ?? 'the destination'}`;
    case 'trash':
      return 'Move matching files to the Recycle Bin';
    case 'permanent_delete':
      return 'Permanently delete matching files';
    case 'compress':
      return 'Compress matching files to ZIP';
  }
}

function followUpDescription(action: FindAndActAction): string {
  switch (action.type) {
    case 'move':
      return `Move the found files to ${action.destination}.`;
    case 'copy':
      return `Copy the found files to ${action.destination}.`;
    case 'trash':
      return 'Move the found files to the Windows Recycle Bin (reversible).';
    case 'permanent_delete':
      return 'Permanently delete the found files — skips the Recycle Bin, cannot be undone.';
    case 'compress':
      return 'Compress the found files into a ZIP archive.';
  }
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

  constructor(
    private readonly registry: ToolRegistry,
    private readonly memory?: { resolve(query: string): Promise<string | null> }
  ) {}

  async generate(prompt: string, _opts?: LLMGenerateOptions): Promise<LLMResult> {
    return {
      text:
        'The local heuristic planner plans filesystem operations using built-in rules. ' +
        `Configure a remote LLM provider to get a generative response. (prompt: ${prompt.slice(0, 80)})`,
      provider: this.id
    };
  }

  async plan(request: AgentRequest, context: AgentContext): Promise<PlannedResponse> {
    // Follow-up requests ("Only on D drive", "Only above 500 MB") inherit the
    // previous request's criteria instead of restarting from scratch.
    const text = mergeFollowUp(context.previousRequestText, request.text);
    // Phase 19: personal file memory. When the request references a remembered
    // location ("my AI projects") with no explicit path, resolve it from memory
    // — memory NEVER overrides an explicit path/instruction.
    let effectiveContext = context;
    if (this.memory && /\bmy\s+[a-z]/i.test(text)) {
      const memQuery = text.match(/\bmy\s+([a-z][a-z0-9 _-]{1,40})/i)?.[1] ?? '';
      if (memQuery) {
        const memPath = await this.memory.resolve(memQuery);
        if (memPath && !context.currentDir) {
          effectiveContext = { ...context, currentDir: memPath };
        }
      }
    }
    const intent = parseIntent(text, effectiveContext);
    const steps = this.buildSteps(intent, effectiveContext);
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

  buildFollowUp(step: AgentPlanStep, result: ToolResult): Promise<AgentPlanStep[] | null> | AgentPlanStep[] | null {
    // Cleanup analysis → propose a Recycle-Bin plan (nothing runs unconfirmed).
    if ((step.tool === 'find_cleanup_candidates' || step.tool === 'find_cleanup_candidates_pc') && result.ok && result.data) {
      const candidates = (result.data as { candidates?: { path: string; size?: number }[] }).candidates ?? [];
      if (candidates.length === 0) return null;
      const paths = candidates.map((c) => c.path);
      const totalSize = candidates.reduce((a, c) => a + (c.size ?? 0), 0);
      const decision = needsConfirmation(this.toolDef('trash', 'high'), paths.length);
      return [
        {
          id: nextId('step'),
          label: `Move ${paths.length} cleanup candidate(s) to the Recycle Bin`,
          description: `Proposed cleanup plan: ${paths.length} item(s), ${this.formatBytes(totalSize)}. Reversible — requires your confirmation.`,
          tool: 'trash',
          args: { paths },
          risk: 'high',
          requiresConfirmation: decision.required,
          affectedPaths: paths,
          status: 'pending'
        }
      ];
    }

    // Duplicate scan → propose a Recycle-Bin follow-up for the duplicate copies.
    if ((step.tool === 'find_duplicates' || step.tool === 'find_duplicates_pc') && result.ok && result.data) {
      const data = result.data as { groups: { files: { path: string }[] }[] };
      if (!Array.isArray(data.groups) || data.groups.length === 0) return null;
      const paths = data.groups.flatMap((g) => g.files.map((f) => f.path));
      if (paths.length === 0) return null;

      const decision = needsConfirmation(this.toolDef('trash', 'high'), paths.length);
      const totalMb = Math.round((result.data as { totalSize?: number }).totalSize ?? 0) / (1024 * 1024);

      return [
        {
          id: nextId('step'),
          label: 'Move duplicate files to the Recycle Bin',
          description: `Move ${paths.length} duplicate file(s) (≈${totalMb.toFixed(1)} MB) to the Recycle Bin — reversible, requires your confirmation.`,
          tool: 'trash',
          args: { paths },
          risk: 'high',
          requiresConfirmation: decision.required,
          affectedPaths: paths,
          status: 'pending'
        }
      ];
    }

    // Step carried a follow-up instruction (find-then-act / organize).
    if (step.followUp) {
      if (step.followUp.kind === 'organize') return this.organizeFollowUps(step, result);
      return this.moveResultsFollowUp(step, result);
    }
    return null;
  }

  /** Build the mutation step for a find-then-act search using its real results. */
  private moveResultsFollowUp(step: AgentPlanStep, result: ToolResult): AgentPlanStep[] | null {
    const fu = step.followUp;
    if (!fu) return null;
    const items = pickEntryList(result.data);
    const paths = items
      .map((e) => (e as { path?: unknown }).path)
      .filter((p): p is string => typeof p === 'string');
    // Zero matches → do NOT propose a mutation ("No matching files found").
    if (paths.length === 0) return null;
    const totalSize = items.reduce<number>((a, e) => {
      const size = (e as { size?: unknown }).size;
      return a + (typeof size === 'number' ? size : 0);
    }, 0);
    const decision = needsConfirmation(this.toolDef(fu.tool, fu.risk), paths.length);
    const plural = paths.length === 1 ? 'item' : 'items';
    return [
      {
        id: nextId('step'),
        label: `${fu.label} (${paths.length} ${plural})`,
        description: `${fu.description} ${paths.length} ${plural}, ${this.formatBytes(totalSize)} — nothing runs without your confirmation.`,
        tool: fu.tool,
        args: { ...fu.args, [fu.pathsKey]: paths },
        risk: fu.risk,
        requiresConfirmation: decision.required,
        affectedPaths: paths,
        status: 'pending'
      }
    ];
  }

  /**
   * Organize: categorize the listed files and propose one confirmed move step
   * per category whose real destination folder exists. Never creates folders
   * silently and never touches code/application files.
   */
  private async organizeFollowUps(step: AgentPlanStep, result: ToolResult): Promise<AgentPlanStep[] | null> {
    const fu = step.followUp;
    if (!fu) return null;
    const data = result.data as { entries?: FileEntry[] } | null;
    const entries = (Array.isArray(data?.entries) ? data.entries : []).filter((e) => e.kind === 'file');
    if (entries.length === 0) return null;
    const home = os.homedir();
    const steps: AgentPlanStep[] = [];
    const grouped = new Map<string, { cat: string; files: FileEntry[] }>();
    for (const e of entries) {
      const dot = e.name.lastIndexOf('.');
      const ext = dot > 0 ? e.name.slice(dot + 1).toLowerCase() : '';
      const cat = categoryForExtension(ext);
      if (!cat) continue;
      const folder = ORGANIZE_DEST[cat.key];
      if (!folder) continue;
      const cur = grouped.get(cat.key) ?? { cat: cat.label, files: [] };
      cur.files.push(e);
      grouped.set(cat.key, cur);
    }
    for (const [key, g] of grouped) {
      const dest = path.join(home, ORGANIZE_DEST[key]);
      // Only propose destinations that really exist — never silent mkdir.
      try {
        if (!(await fsp.stat(dest)).isDirectory()) continue;
      } catch {
        continue;
      }
      const paths = g.files.map((f) => f.path).filter((p) => path.dirname(p) !== dest);
      if (paths.length === 0) continue;
      const totalSize = g.files.reduce((a, f) => a + (f.size || 0), 0);
      steps.push({
        id: nextId('step'),
        label: `Move ${paths.length} ${g.cat.toLowerCase()} to ${dest}`,
        description: `Organize: move ${paths.length} file(s), ${this.formatBytes(totalSize)}, into ${dest}. Requires your confirmation.`,
        tool: 'move',
        args: { sources: paths, destinationDir: dest },
        risk: 'high',
        // Organization is always user-approved — the plan is a proposal, never
        // an automatic reorganization (spec §19).
        requiresConfirmation: true,
        affectedPaths: paths,
        status: 'pending'
      });
    }
    return steps.length > 0 ? steps : null;
  }

  private formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = bytes;
    let i = -1;
    do {
      v /= 1024;
      i += 1;
    } while (v >= 1024 && i < units.length - 1);
    return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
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
      case 'search':
        return this.searchSteps(intent, context);

      // Phase 8 content search: refresh the local index for the scope (a
      // read-only incremental build), then search extracted text.
      case 'content_search': {
        const root = intent.scope?.rootDir ?? context.currentDir ?? os.homedir();
        const query = (intent.criteria?.query ?? '').replace(/["']/g, '').trim();
        if (!query) return [];
        return [
          step({
            label: `Search contents of ${root}`,
            description: 'Incrementally index file contents (text, code, Office docs, PDFs) in the scope, then search them for the phrase. Protected system folders are excluded.',
            tool: 'search_content',
            args: { rootDir: root, query, limit: 50 },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];
      }

      // Compound find-then-act: the search step runs read-only; the mutation is
      // proposed by buildFollowUp only after real results exist (never guessed).
      case 'find_and_act': {
        const action = intent.action;
        if (!action) return [];
        const steps = this.searchSteps(intent, context);
        if (steps.length === 0) return [];
        const rootForZip = intent.scope?.rootDir ?? context.currentDir ?? os.homedir();
        const baseArgs =
          action.type === 'move' || action.type === 'copy'
            ? { destinationDir: action.destination }
            : action.type === 'compress'
              ? { destZip: path.join(rootForZip, 'Archive.zip') }
              : {};
        steps[0].followUp = {
          kind: 'move_results',
          tool: toolForAction(action.type),
          risk: riskForAction(action.type),
          label: followUpLabel(action),
          description: followUpDescription(action),
          args: baseArgs,
          pathsKey: action.type === 'trash' || action.type === 'permanent_delete' ? 'paths' : 'sources'
        };
        return steps;
      }

      case 'organize': {
        if (intent.scope?.type === 'this_pc') return [];
        const root = intent.scope?.rootDir ?? context.currentDir ?? '';
        if (!root) return [];
        return [
          step({
            label: 'Analyze the folder',
            description: `List the files in ${root} to categorize them.`,
            tool: 'list_directory',
            args: { path: root },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: [],
            followUp: {
              kind: 'organize',
              tool: 'move',
              risk: 'high',
              label: 'Move files to category folders',
              description: 'Propose moving files into category folders (Pictures, Videos, Music, Documents, Archives).',
              args: { rootDir: root },
              pathsKey: 'sources'
            }
          })
        ];
      }

      case 'restore': {
        // Restore-all: real item discovery happens inside the tool (list →
        // restore each), so only real Recycle Bin contents are ever touched.
        if (intent.restoreAll) {
          return [
            step({
              label: 'Restore all items from the Recycle Bin',
              description: 'Restore every item currently in the Windows Recycle Bin to its original location.',
              tool: 'restore_items',
              args: { all: true },
              risk: 'medium',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
        if (!intent.targetName) return [];
        return [
          step({
            label: `Restore "${intent.targetName}"`,
            description: 'Restore the item from the Windows Recycle Bin to its original location.',
            tool: 'restore',
            args: { name: intent.targetName },
            risk: 'medium',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];
      }

      case 'list_recycle_bin':
        return [
          step({
            label: 'List the Recycle Bin',
            description: 'Read the current contents of the Windows Recycle Bin (real OS data).',
            tool: 'list_recycle_bin',
            args: {},
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'empty_recycle_bin':
        return [
          step({
            label: 'Empty the Recycle Bin',
            description: 'Permanently delete every item in the Recycle Bin. Irreversible — requires explicit confirmation.',
            tool: 'empty_recycle_bin',
            args: {},
            risk: 'destructive',
            requiresConfirmation: true,
            affectedPaths: []
          })
        ];

      case 'vision_analyze': {
        const vPath = intent.targetPath;
        return [
          step({
            label: vPath ? `Analyze ${vPath} with AI Vision` : 'Analyze with AI Vision',
            description: 'Runs only when a vision provider is configured; otherwise reports not-configured honestly.',
            tool: 'vision_analyze',
            args: { path: vPath ?? null },
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: vPath ? [vPath] : []
          })
        ];
      }

      case 'memory_add':
        return [
          step({
            label: `Remember "${intent.memoryLabel}"`,
            description: intent.targetPath
              ? `Save a file memory: "${intent.memoryLabel}" → ${intent.targetPath}.`
              : `Save a file memory: "${intent.memoryLabel}" (no path — saved as a note).`,
            tool: 'memory_add',
            args: { label: intent.memoryLabel, path: intent.targetPath ?? null },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: intent.targetPath ? [intent.targetPath] : []
          })
        ];

      case 'memory_list':
        return [
          step({
            label: 'List your saved file memories',
            description: 'Show the real saved memory entries with their paths and staleness.',
            tool: 'memory_list',
            args: {},
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'memory_remove':
        return [
          step({
            label: `Forget "${intent.memoryLabel}"`,
            description: 'Remove the memory entry with that label (unique match required — ambiguity is reported, never guessed).',
            tool: 'memory_remove',
            args: { label: intent.memoryLabel },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      // Phase 21: "Every Sunday analyze Downloads" → automation DRAFT. The
      // step is confirmation-gated: nothing is scheduled until the user
      // approves. Created with the report-only policy (never auto-deletes).
      case 'schedule_automation': {
        const weekdays: Record<string, number> = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
        const day = intent.targetName ? weekdays[intent.targetName] : undefined;
        if (day === undefined || !intent.targetPath) return [];
        const folderLabel = intent.memoryLabel ?? 'folder';
        return [
          step({
            label: `Schedule a weekly ${folderLabel} analysis`,
            description: `Draft: analyze ${intent.targetPath} every ${intent.targetName} (report-only — nothing is deleted). Requires your approval.`,
            tool: 'create_automation',
            args: { day, at: '09:00', scopeDir: intent.targetPath, action: 'cleanup_report' },
            risk: 'medium',
            requiresConfirmation: true,
            affectedPaths: []
          })
        ];
      }

      case 'open_file':
        return [
          step({
            label: `Open ${intent.targetPath}`,
            description: 'Open the file with its default application.',
            tool: 'open_file',
            args: { path: intent.targetPath },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: intent.targetPath ? [intent.targetPath] : []
          })
        ];

      case 'open_location':
        return [
          step({
            label: 'Open the folder containing the results',
            description: `Navigate to ${intent.targetPath}.`,
            tool: 'open_folder',
            args: { path: intent.targetPath },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: intent.targetPath ? [intent.targetPath] : []
          })
        ];

      // Phase 5.2: unified Share / Send To — the destination is resolved
      // against the REAL registry at execution time (never guessed).
      case 'share_send': {
        const paths = intent.targetPaths ?? [];
        const dest = intent.destinationQuery ?? '';
        const label = paths.length > 0 ? `Share ${paths.length} item(s) via ${dest}` : `Share via ${dest}`;
        return [
          step({
            label,
            description: `Share the selected item(s) with the real Windows destination "${dest}".`,
            tool: 'share_send',
            args: { paths, destinationQuery: dest },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: paths
          })
        ];
      }

      case 'find_large_files': {
        const c = intent.criteria;
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: c?.ext ? 'Find large .' + c.ext + ' files on all drives' : 'Find large files on all drives',
              description: 'Scan every drive for large files' + (c?.ext ? ` (.${c.ext})` : '') + ' and aggregate the results.',
              tool: 'search_pc',
              args: { minSize: c?.minSize, ext: c?.ext },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: `Find old files on all drives (${days} days)`,
              description: `Scan every drive for files not modified in ${days} days and aggregate the results.`,
              tool: 'search_pc',
              args: { maxModified: Date.now() - days * 24 * 60 * 60 * 1000 },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Find recent files on all drives',
              description: 'Scan every drive for the most recently modified files and aggregate the results.',
              tool: 'search_pc',
              args: { minModified: Date.now() - 7 * 24 * 60 * 60 * 1000 },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Scan all drives for duplicates',
              description: 'Scan every accessible drive for duplicate files and aggregate the groups.',
              tool: 'find_duplicates_pc',
              args: {},
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Find empty folders on all drives',
              description: 'Scan every accessible drive for empty folders and aggregate the results.',
              tool: 'find_empty_folders_pc',
              args: {},
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Find largest folders on all drives',
              description: 'Scan every accessible drive for the folders consuming the most space and aggregate the results.',
              tool: 'find_largest_folders_pc',
              args: { limit: 10 },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        // "How much space is my PC using?" — report every accessible drive.
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Measure all drives',
              description: 'Report total capacity, used and free space across every accessible drive.',
              tool: 'list_drives',
              args: {},
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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
        if (intent.scope?.type === 'specific_drive' && intent.scope.rootDir) {
          return [
            step({
              label: `Check disk usage on ${intent.scope.rootDir}`,
              description: 'Report capacity, used and free space for this drive.',
              tool: 'get_disk_usage',
              args: { path: intent.scope.rootDir },
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
        return [
          step({
            label: 'Check disk usage across all drives',
            description: 'Report capacity, used and free space for every accessible drive.',
            tool: 'list_drives',
            args: {},
            risk: 'read',
            requiresConfirmation: false,
            affectedPaths: []
          })
        ];

      case 'cleanup':
        if (intent.scope?.type === 'this_pc') {
          return [
            step({
              label: 'Find cleanup candidates on all drives',
              description: 'Scan every accessible drive for large, temp, old and empty items safe to clean.',
              tool: 'find_cleanup_candidates_pc',
              args: {},
              risk: 'read',
              requiresConfirmation: false,
              affectedPaths: []
            })
          ];
        }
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

      case 'open_folder':
        return [
          step({
            label: `Open ${intent.targetPath}`,
            description: 'Open the folder in the system file explorer.',
            tool: 'open_folder',
            args: { path: intent.targetPath },
            risk: 'low',
            requiresConfirmation: false,
            affectedPaths: intent.targetPath ? [intent.targetPath] : []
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
        const sources = intent.targetPaths ?? context.selectedFiles ?? [];
        if (sources.length === 0) return [];
        const decision = needsConfirmation(this.toolDef('move', 'high'), sources.length);
        return [
          step({
            label: `Move ${sources.length} item(s)`,
            description: `Move ${sources.length} item(s) to ${intent.targetPath}.`,
            tool: 'move',
            args: { sources, destinationDir: intent.targetPath },
            risk: 'high',
            requiresConfirmation: decision.required,
            affectedPaths: sources
          })
        ];
      }

      case 'delete': {
        const sources = intent.targetPaths ?? context.selectedFiles ?? [];
        if (sources.length === 0) return [];
        const decision = needsConfirmation(this.toolDef('trash', 'high'), sources.length);
        return [
          step({
            label: `Move ${sources.length} item(s) to the Recycle Bin`,
            description: `Move ${sources.length} item(s) to the Windows Recycle Bin (reversible).`,
            tool: 'trash',
            args: { paths: sources },
            risk: 'high',
            requiresConfirmation: decision.required,
            affectedPaths: sources
          })
        ];
      }

      case 'permanent_delete': {
        const sources = intent.targetPaths ?? context.selectedFiles ?? [];
        if (sources.length === 0) return [];
        const decision = needsConfirmation(this.toolDef('delete', 'destructive'), sources.length);
        return [
          step({
            label: `Permanently delete ${sources.length} item(s)`,
            description: 'Permanently delete the selected items — this skips the Recycle Bin and cannot be undone.',
            tool: 'delete',
            args: { paths: sources },
            risk: 'destructive',
            requiresConfirmation: decision.required,
            affectedPaths: sources
          })
        ];
      }

      case 'compress': {
        const sources = intent.targetPaths ?? context.selectedFiles ?? [];
        if (sources.length === 0) return [];
        const dir = context.currentDir ?? '';
        const decision = needsConfirmation(this.toolDef('compress_zip', 'medium'), sources.length);
        return [
          step({
            label: `Compress ${sources.length} item(s) to ZIP`,
            description: 'Create a ZIP archive of the selected items in the current folder.',
            tool: 'compress_zip',
            args: { sources, destZip: `${dir}\\Archive.zip` },
            risk: 'medium',
            requiresConfirmation: decision.required,
            affectedPaths: sources
          })
        ];
      }

      case 'extract': {
        const zipPath = intent.targetPath ?? context.selectedFiles?.[0] ?? '';
        const dir = context.currentDir ?? '';
        if (!zipPath || !dir) return [];
        const decision = needsConfirmation(this.toolDef('extract_zip', 'medium'), 1);
        return [
          step({
            label: 'Extract the archive here',
            description: 'Extract the selected ZIP archive into the current folder.',
            tool: 'extract_zip',
            args: { zipPath, destDir: dir },
            risk: 'medium',
            requiresConfirmation: decision.required,
            affectedPaths: [zipPath]
          })
        ];
      }

      case 'rename':
      case 'copy_files':
        // These need explicit paths/names from the user — never invented.
        return [];

      case 'clarify':
      case 'unsupported':
        return [];
    }
  }

  /**
   * Steps for a plain search / compound find-then-act. `intent.criteria`
   * drives the search; scope (whole-PC vs folder vs drive) picks the tool.
   */
  private searchSteps(intent: ParsedIntent, context: AgentContext): AgentPlanStep[] {
    const rootDir = intent.criteria?.rootDir ?? context.currentDir ?? '';
    const c = intent.criteria;
    const step = (partial: Omit<AgentPlanStep, 'id' | 'status'>): AgentPlanStep => ({
      ...partial,
      id: nextId('step'),
      status: 'pending'
    });
    // Whole-PC scope: aggregate the search across every accessible drive.
    if (intent.scope?.type === 'this_pc') {
      return [
        step({
          label: 'Search all drives',
          description: c?.ext
            ? `Search every drive for .${c.ext} files${c?.query ? ` matching "${c.query}"` : ''}.`
            : 'Search every drive for matching files.',
          tool: 'search_pc',
          args: {
            query: c?.query,
            ext: c?.ext,
            minSize: c?.minSize,
            maxSize: c?.maxSize,
            minModified: c?.minModified,
            maxModified: c?.maxModified
          },
          risk: 'read',
          requiresConfirmation: false,
          affectedPaths: []
        })
      ];
    }
    if (c?.minSize !== undefined || c?.maxSize !== undefined) {
      const decision = needsConfirmation(this.toolDef('search_by_size'), 0);
      return [
        step({
          label: 'Search files by size',
          description:
            c.minSize !== undefined && c.maxSize !== undefined
              ? `Find files between ${c.minSize} and ${c.maxSize} bytes.`
              : c.minSize !== undefined
                ? `Find files larger than ${c.minSize} bytes.`
                : `Find files smaller than ${c.maxSize} bytes.`,
          tool: 'search_by_size',
          args: { rootDir, minSize: c.minSize, maxSize: c.maxSize, ext: c.ext },
          risk: 'read',
          requiresConfirmation: decision.required,
          affectedPaths: []
        })
      ];
    }
    if (c?.minModified !== undefined || c?.maxModified !== undefined) {
      return [
        step({
          label: c?.ext ? `Search for old .${c.ext} files` : 'Search files by date',
          description: c?.ext
            ? `Find .${c.ext} files modified within the requested time window.`
            : 'Find files modified within the requested time window.',
          tool: 'search_by_date',
          args: { rootDir, minModified: c.minModified, maxModified: c.maxModified, ext: c.ext },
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
