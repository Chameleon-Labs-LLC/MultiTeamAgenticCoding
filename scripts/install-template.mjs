#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { analyzeRepository, applyConflicts, buildConflicts, loadTemplate, previewConflict, repoRootFromHere } from './lib/multi-team-shared.mjs';

const repoRoot = repoRootFromHere(import.meta.url);
const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) {
  console.log('Usage: node scripts/install-template.mjs [--tui|--plan|--apply] /path/to/repo');
  process.exit(0);
}
const mode = args.includes('--apply') ? 'apply' : args.includes('--plan') ? 'plan' : 'tui';
const target = args.at(-1);
if (!target || target.startsWith('--')) {
  console.error('Usage: node scripts/install-template.mjs [--tui|--plan|--apply] /path/to/repo');
  process.exit(1);
}
const analysis = analyzeRepository(target);
const selected = Object.fromEntries(Object.entries(analysis.pathRecommendations).map(([role, rec]) => [role, rec.selected]));
const template = loadTemplate(repoRoot, analysis, selected);
const conflicts = buildConflicts(template, analysis);

if (mode === 'plan') {
  console.log(`# Install plan for ${analysis.root}`);
  console.log('');
  for (const warning of analysis.warnings) console.log(`- warning: ${warning}`);
  for (const rec of analysis.recommendations) console.log(`- recommendation: ${rec}`);
  console.log('');
  for (const conflict of conflicts.slice(0, 12)) {
    console.log(previewConflict(conflict));
    console.log('');
  }
  process.exit(0);
}

if (mode === 'apply') {
  const logs = applyConflicts(conflicts, analysis);
  console.log(`Installed into ${analysis.root}`);
  for (const line of logs) console.log(`- ${line}`);
  process.exit(0);
}

const env = { ...process.env, MULTI_TEAM_TARGET_REPO: analysis.root };
const result = spawnSync('pi', ['--extension', './ext/multi-team-installer.ts', 'Review the install plan, explain key path mappings, then apply it when asked.'], { cwd: repoRoot, env, stdio: 'inherit' });
process.exit(result.status ?? 1);
