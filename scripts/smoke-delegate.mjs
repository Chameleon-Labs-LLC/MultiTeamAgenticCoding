#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { ensureRuntimePaths, renderAgentPrompt, repoRootFromHere } from './lib/multi-team-shared.mjs';

const repoRoot = repoRootFromHere(import.meta.url);
const runtime = ensureRuntimePaths(repoRoot);
const authPath = path.join(process.env.HOME || '', '.pi', 'agent', 'auth.json');
const auth = existsSync(authPath) ? JSON.parse(readFileSync(authPath, 'utf8')) : {};
const provider = process.env.ANTHROPIC_API_KEY || auth.anthropic ? 'anthropic'
  : process.env.OPENAI_API_KEY || auth.openai ? 'openai'
  : process.env.GEMINI_API_KEY || auth.google ? 'google'
  : '';

if (!provider) {
  console.error('No Pi provider credentials found. Configure /login or set ANTHROPIC_API_KEY / OPENAI_API_KEY / GEMINI_API_KEY first.');
  process.exit(2);
}

const prompt = 'Smoke test: you MUST use delegate() at least once, do not edit files, and end your response with SMOKE_OK if delegation succeeded.';
const result = spawnSync('pi', [
  '--provider', provider,
  '--extension', './ext/multi-team.ts',
  '--append-system-prompt', renderAgentPrompt(repoRoot, 'orchestrator', runtime.sessionDir, runtime.conversationLog),
  '--print',
  prompt,
], {
  cwd: repoRoot,
  env: {
    ...process.env,
    MULTI_TEAM_CURRENT_AGENT: 'orchestrator',
    MULTI_TEAM_SESSION_DIR: runtime.sessionDir,
    MULTI_TEAM_CONVERSATION_LOG: runtime.conversationLog,
  },
  stdio: 'inherit',
});
process.exit(result.status ?? 1);
