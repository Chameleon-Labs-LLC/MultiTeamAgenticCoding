import { spawn } from 'node:child_process';
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from '@mariozechner/pi-coding-agent';
import { Type } from '@sinclair/typebox';
import { MissionControlOverlay } from './mission-control.js';
import {
  agentSupportsDelegate,
  agentTools,
  appendConversationLog,
  ensureRuntimePaths,
  loadConfig,
  renderAgentPrompt,
  repoRootFromHere,
  resolveDelegateTarget,
} from '../scripts/lib/multi-team-shared.mjs';

const DelegateSchema = Type.Object({
  to: Type.String({ description: 'Team name, lead name, or member name to delegate to.' }),
  question: Type.String({ description: 'Task, question, or request to delegate.' }),
});

interface RunResult {
  text: string;
  tokens: number;
  cost: number;
  exitCode: number;
  error?: string;
}

export default function register(pi: ExtensionAPI): void {
  const repoRoot = repoRootFromHere(import.meta.url);
  const config = loadConfig(repoRoot);
  const currentAgent = (process.env.MULTI_TEAM_CURRENT_AGENT || 'orchestrator').trim();
  const autoOverlay = process.env.MULTI_TEAM_STARTUP_OVERLAY === '1';
  const seededRuntime = ensureRuntimePaths(repoRoot);
  const runtime = {
    ...seededRuntime,
    sessionDir: process.env.MULTI_TEAM_SESSION_DIR || seededRuntime.sessionDir,
    conversationLog: process.env.MULTI_TEAM_CONVERSATION_LOG || seededRuntime.conversationLog,
  };
  let lastCtx: ExtensionContext | null = null;
  let overlayOpen = false;
  const state = {
    recent: ['Startup overlay active.', 'Press Ctrl+Alt+M or use /control-room for the keyboard overlay.'],
  };

  function buildOverlayShortcuts(): string[] {
    return [
      'Ctrl+Alt+M — open mission control overlay',
      '/control-room — open mission control overlay',
      'delegate() — orchestrator/leads delegate work',
      'Interactive startup shows widget immediately',
      'Headless runs still work via just run',
    ];
  }

  async function openMissionControl(ctx: ExtensionContext): Promise<void> {
    if (!ctx.hasUI) {
      ctx.ui.notify('Mission Control requires interactive mode', 'error');
      return;
    }
    overlayOpen = true;
    await ctx.ui.custom<void>((tui, theme, _keybindings, done) => new MissionControlOverlay(tui, theme, {
      currentAgent,
      modelLabel: ctx.model?.id || 'no-model',
      shortcuts: buildOverlayShortcuts(),
      teams: (config.teams || []).map((team: any) => ({
        name: team['team-name'],
        lead: team.lead?.name || 'lead',
        members: (team.members || []).map((member: any) => `${member.name} — ${member['consult-when'] || member.consultWhen || 'specialist'}`),
      })),
      recent: () => state.recent,
      onClose: () => done(undefined),
    }), {
      overlay: true,
      overlayOptions: { anchor: 'center', width: '70%', maxHeight: '80%', margin: 1 },
    });
    overlayOpen = false;
  }

  function updateDashboard(ctx: ExtensionContext | null): void {
    if (!ctx?.hasUI) return;
    ctx.ui.setStatus('multi-team', ctx.ui.theme.fg('accent', 'Ctrl+Alt+M mission-control'));
  }

  async function runChild(agentId: string, question: string): Promise<RunResult> {
    return new Promise((resolve) => {
      const childEnv = {
        ...process.env,
        MULTI_TEAM_CURRENT_AGENT: agentId,
        MULTI_TEAM_SESSION_DIR: runtime.sessionDir,
        MULTI_TEAM_CONVERSATION_LOG: runtime.conversationLog,
      };
      const args: string[] = [
        '--mode', 'json',
        '--no-session',
        '--append-system-prompt', renderAgentPrompt(repoRoot, agentId, runtime.sessionDir, runtime.conversationLog),
      ];
      const tools = agentTools(repoRoot, agentId);
      if (tools) args.push('--tools', tools);
      if (agentSupportsDelegate(repoRoot, agentId)) args.push('--extension', './ext/multi-team.ts');
      args.push('--print', question);

      const proc = spawn('pi', args, { cwd: repoRoot, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      let text = '';
      let tokens = 0;
      let cost = 0;
      proc.stdout.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
        const lines = stdout.split('\n');
        stdout = lines.pop() || '';
        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const evt = JSON.parse(line) as any;
            if (evt.type === 'message_end' && evt.message?.role === 'assistant') {
              const parts = (evt.message.content || []).filter((entry: any) => entry.type === 'text').map((entry: any) => entry.text || '');
              if (parts.length) text = parts.join('\n');
              tokens += (evt.message.usage?.input || 0) + (evt.message.usage?.output || 0);
              cost += evt.message.usage?.cost?.total || 0;
            }
          } catch {
            text = line;
          }
        }
      });
      proc.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });
      proc.on('close', (code) => resolve({ text: text || stdout.trim(), tokens, cost, exitCode: code ?? 1, error: code ? stderr.trim() || undefined : undefined }));
      proc.on('error', (error) => resolve({ text: '', tokens, cost, exitCode: 1, error: error.message }));
    });
  }

  const delegateTool: ToolDefinition<typeof DelegateSchema> = {
    name: 'delegate',
    label: 'Delegate',
    description: 'Delegate a task to a lead or member. The widget updates with recent activity.',
    parameters: DelegateSchema,
    async execute(_id, params, _signal, _onUpdate, ctx) {
      lastCtx = ctx;
      const target = resolveDelegateTarget(repoRoot, currentAgent, params.to);
      state.recent.push(`${currentAgent} -> ${target}: ${params.question.slice(0, 80)}`);
      state.entries = state.entries.filter((item) => item.agent !== target);
      state.entries.push({ agent: target, status: 'running', details: 'working...' });
      appendConversationLog(runtime.conversationLog, { from: currentAgent, to: target, message: params.question });
      updateDashboard(ctx);

      const result = await runChild(target, params.question);
      const nextEntry = state.entries.find((item) => item.agent === target);
      if (nextEntry) {
        nextEntry.status = result.exitCode === 0 ? 'done' : 'error';
        nextEntry.details = result.exitCode === 0 ? `${result.tokens} tok | $${result.cost.toFixed(4)}` : (result.error || 'failed');
      }
      appendConversationLog(runtime.conversationLog, { from: target, to: currentAgent, message: result.text, exitCode: result.exitCode });
      state.recent.push(`${target} completed with exit ${result.exitCode}`);
      updateDashboard(ctx);

      return {
        content: [{ type: 'text', text: result.exitCode === 0 ? result.text : `[ERROR] ${result.error || result.text || 'delegate failed'}` }],
        isError: result.exitCode !== 0,
      };
    },
  };

  pi.registerTool(delegateTool);
  pi.registerCommand('control-room', {
    description: 'Open the keyboard-driven mission control overlay.',
    handler: async (_args, ctx) => {
      lastCtx = ctx;
      await openMissionControl(ctx);
      updateDashboard(ctx);
    },
  });
  pi.registerShortcut('ctrl+alt+m', {
    description: 'Open the mission control overlay',
    handler: async (ctx) => {
      lastCtx = ctx;
      await openMissionControl(ctx);
      updateDashboard(ctx);
    },
  });
  pi.on('session_start', async (_event, ctx) => {
    lastCtx = ctx;
    state.recent.push('Session started.');
    updateDashboard(ctx);
    if (ctx.hasUI && currentAgent === 'orchestrator') {
      ctx.ui.notify(
        `Multi-Team Control Room ready\n${config.teams?.length || 0} teams active\nCtrl+Alt+M or /control-room opens Mission Control`,
        'info',
      );
    }
    if (autoOverlay && ctx.hasUI && currentAgent === 'orchestrator') {
      await openMissionControl(ctx);
      updateDashboard(ctx);
    }
  });
  pi.on('session_shutdown', () => {
    if (lastCtx?.hasUI) {
      lastCtx.ui.setStatus('multi-team', undefined);
    }
  });
}
