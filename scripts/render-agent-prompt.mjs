#!/usr/bin/env node
import path from 'node:path';
import { ensureRuntimePaths, renderAgentPrompt, repoRootFromHere } from './lib/multi-team-shared.mjs';

const repoRoot = repoRootFromHere(import.meta.url);
const agent = process.argv[2] || 'orchestrator';
const runtime = ensureRuntimePaths(repoRoot);
process.stdout.write(renderAgentPrompt(repoRoot, agent, runtime.sessionDir, runtime.conversationLog));
