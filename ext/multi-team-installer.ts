import type { ExtensionAPI, ExtensionContext, ToolDefinition } from '@mariozechner/pi-coding-agent';
import { Type } from '@sinclair/typebox';
import { renderDashboard, type DashboardState } from './dashboard.js';
import {
  analyzeRepository,
  applyConflicts,
  buildConflicts,
  cycleConflict,
  loadTemplate,
  previewConflict,
  repoRootFromHere,
} from '../scripts/lib/multi-team-shared.mjs';

const WIDGET_KEY = 'multi-team-installer';
const targetRepo = process.env.MULTI_TEAM_TARGET_REPO || '';
const SetPathSchema = Type.Object({ role: Type.String(), candidate_index: Type.Number() });
const CycleSchema = Type.Object({ relative_path: Type.String() });
const InspectSchema = Type.Object({ limit: Type.Optional(Type.Number()) });
const ApplySchema = Type.Object({});

export default function register(pi: ExtensionAPI): void {
  const repoRoot = repoRootFromHere(import.meta.url);
  const analysis = analyzeRepository(targetRepo);
  const selected = Object.fromEntries(Object.entries(analysis.pathRecommendations).map(([role, rec]) => [role, rec.selected]));
  let conflicts = buildConflicts(loadTemplate(repoRoot, analysis, selected), analysis);
  let lastCtx: ExtensionContext | null = null;

  function refresh() {
    conflicts = buildConflicts(loadTemplate(repoRoot, analysis, selected), analysis);
  }

  function dashboard(): DashboardState {
    return {
      title: 'Multi-Team Installer',
      subtitle: analysis.root,
      entries: [
        ...Object.entries(selected).map(([role, value]) => ({ agent: role, status: 'running' as const, details: String(value) })),
        ...conflicts.slice(0, 6).map((conflict) => ({ agent: conflict.relativePath, status: conflict.action === 'keep' ? 'idle' as const : 'done' as const, details: conflict.action })),
      ],
      recent: [
        ...analysis.warnings,
        ...analysis.recommendations,
        'Use inspect_install() to review merge previews.',
        'Use set_install_path() or cycle_install_conflict() before apply_install().',
      ].slice(-6),
    };
  }

  function update(ctx: ExtensionContext | null) {
    if (!ctx?.hasUI) return;
    ctx.ui.setWidget(WIDGET_KEY, renderDashboard(dashboard(), ctx.ui.theme));
  }

  const inspectTool: ToolDefinition<typeof InspectSchema> = {
    name: 'inspect_install',
    label: 'Inspect Install',
    description: 'Preview path mappings and merge decisions for the target repo.',
    parameters: InspectSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      lastCtx = ctx;
      update(ctx);
      const limit = params.limit || 8;
      const previews = conflicts.slice(0, limit).map((conflict) => previewConflict(conflict));
      return { content: [{ type: 'text', text: previews.join('\n\n') }] };
    },
  };

  const setPathTool: ToolDefinition<typeof SetPathSchema> = {
    name: 'set_install_path',
    label: 'Set Install Path',
    description: 'Choose a different recommended path mapping before applying the install.',
    parameters: SetPathSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      lastCtx = ctx;
      const role = params.role;
      const rec = analysis.pathRecommendations[role as keyof typeof analysis.pathRecommendations];
      if (!rec) return { content: [{ type: 'text', text: `Unknown role: ${role}` }], isError: true };
      const index = Math.max(0, Math.min(rec.candidates.length - 1, params.candidate_index));
      selected[role] = rec.candidates[index];
      refresh();
      update(ctx);
      return { content: [{ type: 'text', text: `${role} -> ${selected[role]}` }] };
    },
  };

  const cycleTool: ToolDefinition<typeof CycleSchema> = {
    name: 'cycle_install_conflict',
    label: 'Cycle Install Conflict',
    description: 'Cycle a merge decision through merge/template/keep.',
    parameters: CycleSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      lastCtx = ctx;
      const conflict = conflicts.find((entry) => entry.relativePath === params.relative_path);
      if (!conflict) return { content: [{ type: 'text', text: `Unknown conflict: ${params.relative_path}` }], isError: true };
      const next = cycleConflict(conflict);
      update(ctx);
      return { content: [{ type: 'text', text: `${params.relative_path} -> ${next}` }] };
    },
  };

  const applyTool: ToolDefinition<typeof ApplySchema> = {
    name: 'apply_install',
    label: 'Apply Install',
    description: 'Write the merged multi-team configuration into the target repository.',
    parameters: ApplySchema,
    async execute(_id, _params, _signal, _onUpdate, ctx) {
      lastCtx = ctx;
      const logs = applyConflicts(conflicts, analysis);
      update(ctx);
      return { content: [{ type: 'text', text: `Installed into ${analysis.root}\n${logs.join('\n')}` }] };
    },
  };

  pi.registerTool(inspectTool);
  pi.registerTool(setPathTool);
  pi.registerTool(cycleTool);
  pi.registerTool(applyTool);
  pi.on('session_shutdown', () => {
    if (lastCtx?.hasUI) lastCtx.ui.setWidget(WIDGET_KEY, undefined);
  });
}
