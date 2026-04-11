import { spawn } from 'node:child_process';
import type { ExtensionAPI, ExtensionContext, ToolDefinition } from '@mariozechner/pi-coding-agent';
import { Type } from '@sinclair/typebox';
import { truncateToWidth, visibleWidth } from '@mariozechner/pi-tui';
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
  let chatMode = false;
  const directChatPrompt = [
    'You are in direct chat mode.',
    'Respond directly as the current model.',
    'Do not act as the multi-team orchestrator.',
    'Do not delegate unless the user explicitly asks to return to multi-agent orchestration.',
    'Keep the interaction conversational and helpful.'
  ].join('\n');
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
      'Enter — launch selected startup action',
      'delegate() — orchestrator/leads delegate work',
      'Headless runs still work via just run',
    ];
  }

  function buildLaunchItems(): Array<{ label: string; prompt: string }> {
    return [
      { label: 'Architecture review', prompt: 'Review this repository architecture, summarize the major subsystems, and recommend the top 3 improvements.' },
      { label: 'Plan a feature', prompt: 'Create an implementation plan for the feature I describe next. Identify affected teams, dependencies, and validation steps.' },
      { label: 'Debug an issue', prompt: 'Investigate the bug I describe next. Triage likely causes, delegate as needed, and return the most likely fix path.' },
      { label: 'Security review', prompt: 'Run a security-oriented review of this codebase and prioritize the most important risks and mitigations.' },
      { label: 'Validation pass', prompt: 'Review the current state of the project for correctness, missing tests, and release readiness.' },
      { label: 'Repo summary', prompt: 'Summarize this repository, its structure, and the best next actions for the team.' },
    ];
  }

  async function openMissionControl(ctx: ExtensionContext): Promise<void> {
    if (!ctx.hasUI) {
      ctx.ui.notify('Mission Control requires interactive mode', 'error');
      return;
    }
    overlayOpen = true;
    const launchPrompt = await ctx.ui.custom<string | undefined>((tui, theme, _keybindings, done) => new MissionControlOverlay(tui, theme, {
      currentAgent,
      modelLabel: ctx.model?.id || 'no-model',
      shortcuts: buildOverlayShortcuts(),
      launchItems: buildLaunchItems(),
      teams: (config.teams || []).map((team: any) => ({
        name: team['team-name'],
        lead: team.lead?.name || 'lead',
        members: (team.members || []).map((member: any) => `${member.name} — ${member['consult-when'] || member.consultWhen || 'specialist'}`),
      })),
      recent: () => state.recent,
      onClose: (action) => done(action),
    }), {
      overlay: true,
      overlayOptions: {
        anchor: 'center',
        width: '100%',
        maxHeight: '100%',
        margin: 0,
      },
    });
    overlayOpen = false;
    if (launchPrompt) {
      state.recent.push(`Launch action selected: ${launchPrompt.slice(0, 60)}`);
      await pi.sendUserMessage(launchPrompt);
    }
  }

  function updateDashboard(ctx: ExtensionContext | null): void {
    if (!ctx?.hasUI) return;
    ctx.ui.setFooter((tui, theme, _footerData) => ({
      invalidate() {},
      render(width: number): string[] {
        const left = theme.fg('accent', 'Ctrl+Alt+M mission-control') + theme.fg('dim', '  Ctrl+Alt+C chat-mode');
        const right = ' ' + theme.fg('accent', currentAgent) + theme.fg('dim', chatMode ? ' • Chat' : ' • Team');
        const pad = ' '.repeat(Math.max(1, width - visibleWidth(left) - visibleWidth(right)));
        return [truncateToWidth(left + pad + right, width)];
      },
    }));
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

  pi.on('before_agent_start', async (event) => {
    if (!chatMode || currentAgent !== 'orchestrator') return;
    return { systemPrompt: directChatPrompt };
  });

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
  pi.registerCommand('chat-mode', {
    description: 'Toggle direct chat mode for the current model, bypassing the orchestrator prompt.',
    handler: async (_args, ctx) => {
      chatMode = !chatMode;
      state.recent.push(`Chat mode ${chatMode ? 'enabled' : 'disabled'}`);
      ctx.ui.notify(chatMode ? 'Chat mode enabled' : 'Chat mode disabled', 'info');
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
  pi.registerShortcut('ctrl+alt+c', {
    description: 'Toggle direct chat mode',
    handler: async (ctx) => {
      chatMode = !chatMode;
      state.recent.push(`Chat mode ${chatMode ? 'enabled' : 'disabled'}`);
      ctx.ui.notify(chatMode ? 'Chat mode enabled' : 'Chat mode disabled', 'info');
      updateDashboard(ctx);
    },
  });
  pi.on('session_start', async (_event, ctx) => {
    lastCtx = ctx;
    state.recent.push('Session started.');
    updateDashboard(ctx);
    if (ctx.hasUI && currentAgent === 'orchestrator') {
      ctx.ui.notify(
        `Multi-Team Control Room ready\n${config.teams?.length || 0} teams active\nCtrl+Alt+M or /control-room opens Mission Control\nCtrl+Alt+C or /chat-mode toggles direct chat`,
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
      lastCtx.ui.setFooter(undefined);
    }
  });
}
