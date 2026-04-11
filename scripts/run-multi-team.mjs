#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { ensureRuntimePaths, renderAgentPrompt, repoRootFromHere } from './lib/multi-team-shared.mjs';

const repoRoot = repoRootFromHere(import.meta.url);
const runtime = ensureRuntimePaths(repoRoot);
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/run-multi-team.mjs [--tui|--headless] [--resume] [--prompt "..."]');
  process.exit(0);
}
const tui = args.includes('--tui');
const resume = args.includes('--resume');
const promptIndex = args.indexOf('--prompt');
const prompt = promptIndex >= 0 ? args[promptIndex + 1] : '';

const piArgs = ['--extension', './ext/multi-team.ts'];
if (resume) {
  piArgs.push('--continue');
} else {
  piArgs.push('--append-system-prompt', renderAgentPrompt(repoRoot, 'orchestrator', runtime.sessionDir, runtime.conversationLog));
  if (!tui) piArgs.push('--print');
  if (prompt) piArgs.push(prompt);
}

const env = {
  ...process.env,
  MULTI_TEAM_CURRENT_AGENT: 'orchestrator',
  MULTI_TEAM_SESSION_DIR: runtime.sessionDir,
  MULTI_TEAM_CONVERSATION_LOG: runtime.conversationLog,
  MULTI_TEAM_STARTUP_OVERLAY: tui ? '1' : '0',
};
const result = spawnSync('pi', piArgs, { cwd: repoRoot, env, stdio: 'inherit' });
process.exit(result.status ?? 1);
