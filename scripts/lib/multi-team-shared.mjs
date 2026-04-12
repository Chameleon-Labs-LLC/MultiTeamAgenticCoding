import fs from 'node:fs';
import path from 'node:path';
import yaml from 'yaml';

const SKIP_DIRS = new Set(['.git', 'node_modules', '.venv', 'venv', 'dist', 'build', 'coverage', '__pycache__']);
const ROLE_PATTERNS = {
  frontend: ['src/frontend', 'frontend', 'src/ui', 'ui', 'web', 'app', 'apps/web', 'client', 'packages/web'],
  backend: ['src/backend', 'backend', 'server', 'api', 'services', 'apps/api', 'packages/api', 'src/server'],
  tests: ['tests', 'test', '__tests__', 'spec', 'specs/tests'],
  docs: ['docs', 'documentation', 'wiki'],
  specs: ['specs', 'docs/specs', 'plans', 'docs/plans'],
};
const FRAMEWORK_HINTS = {
  'package.json': 'Node/TypeScript project detected',
  'pyproject.toml': 'Python project detected',
  'requirements.txt': 'Python requirements file detected',
  'Cargo.toml': 'Rust project detected',
  'go.mod': 'Go project detected',
  'pom.xml': 'Java/Maven project detected',
};
const PATH_TOKENS = {
  'src/frontend/': 'frontend',
  'src/backend/': 'backend',
  'tests/': 'tests',
  'docs/': 'docs',
  'specs/': 'specs',
};

export function repoRootFromHere(importMetaUrl) {
  let current = path.resolve(path.dirname(new URL(importMetaUrl).pathname));
  while (true) {
    if (fs.existsSync(path.join(current, 'README.md')) && fs.existsSync(path.join(current, '.pi', 'multi-team'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return current;
    current = parent;
  }
}

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function iterDirectories(root, maxDepth = 4) {
  const results = [];
  function walk(current, depth) {
    if (depth > maxDepth) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      const full = path.join(current, entry.name);
      results.push(full);
      walk(full, depth + 1);
    }
  }
  walk(root, 1);
  return results;
}

function scoreCandidate(role, relative) {
  const rel = relative.toLowerCase().replace(/^\/+|\/+$/g, '');
  let score = 0;
  for (const [idx, pattern] of ROLE_PATTERNS[role].entries()) {
    const needle = pattern.toLowerCase().replace(/^\/+|\/+$/g, '');
    if (rel === needle) score = Math.max(score, 100 - idx);
    else if (rel.startsWith(needle + '/')) score = Math.max(score, 80 - idx);
    else if (rel.includes(needle)) score = Math.max(score, 55 - idx);
  }
  return score;
}

function recommendRole(role, dirs, fallback, reason) {
  const scored = dirs
    .map((rel) => [scoreCandidate(role, rel), rel])
    .filter(([score]) => score > 0)
    .sort((a, b) => b[0] - a[0] || a[1].length - b[1].length || a[1].localeCompare(b[1]));
  const candidates = scored.slice(0, 8).map(([, rel]) => rel);
  if (!candidates.includes(fallback)) candidates.push(fallback);
  return { role, selected: scored.length ? scored[0][1] : fallback, candidates, reason };
}

function inspectDirectorySignals(root, relative, maxDepth = 2) {
  const full = path.join(root, relative);
  const signals = { python: 0, frontend: 0 };
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) return signals;

  function walk(current, depth) {
    if (depth > maxDepth) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(current, entry.name), depth + 1);
        continue;
      }
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.py')) signals.python += 1;
      if (
        lower.endsWith('.tsx') ||
        lower.endsWith('.jsx') ||
        lower.endsWith('.vue') ||
        lower.endsWith('.svelte') ||
        lower === 'index.html'
      ) {
        signals.frontend += 1;
      }
    }
  }

  walk(full, 0);
  return signals;
}

export function analyzeRepository(repoRoot) {
  const root = path.resolve(repoRoot);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) {
    throw new Error(`Repository path does not exist: ${root}`);
  }
  const directories = iterDirectories(root).map((dir) => path.relative(root, dir)).sort();
  const topFiles = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort();
  const pathRecommendations = {
    frontend: recommendRole('frontend', directories, 'src/frontend', 'Best match for UI/client code ownership.'),
    backend: recommendRole('backend', directories, 'src/backend', 'Best match for API/server/integration work.'),
    tests: recommendRole('tests', directories, 'tests', 'Best match for QA automation and regression coverage.'),
    docs: recommendRole('docs', directories, 'docs', 'Best match for architecture notes and implementation docs.'),
    specs: recommendRole('specs', directories, 'specs', 'Best match for planning artifacts and product specs.'),
  };
  const frameworkHints = Object.entries(FRAMEWORK_HINTS)
    .filter(([name]) => fs.existsSync(path.join(root, name)))
    .map(([, msg]) => msg);
  const pythonProject = topFiles.includes('pyproject.toml') || topFiles.includes('requirements.txt');
  const appSignals = directories.includes('app') ? inspectDirectorySignals(root, 'app') : null;

  if (pythonProject && appSignals?.python && pathRecommendations.backend.selected === 'src/backend') {
    pathRecommendations.backend.selected = 'app';
    pathRecommendations.backend.candidates = ['app', ...pathRecommendations.backend.candidates.filter((candidate) => candidate !== 'app')];
  }

  if (appSignals?.python && !appSignals.frontend && pathRecommendations.frontend.selected === 'app') {
    pathRecommendations.frontend.selected = 'src/frontend';
  }

  const warnings = [];
  const recommendations = [];
  const hasExistingInstall = fs.existsSync(path.join(root, '.pi', 'multi-team'));
  const hasExistingPiAgents = fs.existsSync(path.join(root, '.pi', 'agents'));
  if (hasExistingInstall) warnings.push('Existing .pi/multi-team install found — installer will preserve local customizations and create backups before writing.');
  if (hasExistingPiAgents && !hasExistingInstall) recommendations.push('Existing .pi/agents directory found — keep it for single-agent flows, but point users at .pi/multi-team/agents/orchestrator.md for the team workflow.');
  if (pathRecommendations.frontend.selected === 'src/frontend') recommendations.push('No obvious frontend directory found. If this repo is backend-only, remap Frontend Dev or remove it.');
  if (pathRecommendations.backend.selected === 'src/backend') recommendations.push('No obvious backend directory found. Consider remapping Backend Dev to server/, api/, or services/.');
  if (pathRecommendations.tests.selected === 'tests') recommendations.push('No clear test directory found. QA Engineer will default to tests/.');
  if (directories.some((d) => d.startsWith('apps/')) || directories.some((d) => d.startsWith('packages/'))) recommendations.push('Monorepo layout detected. Consider splitting engineering workers by package family after the base install is stable.');
  return { root, directories, topFiles, pathRecommendations, frameworkHints, warnings, recommendations, hasExistingInstall, hasExistingPiAgents };
}

export function sanitizeClaudeSettings(repoRoot) {
  return JSON.stringify({ permissions: { allow: ['Bash(do echo:*)', `Read(${repoRoot}/**)`] } }, null, 2) + '\n';
}

export function templateFiles(templateRoot) {
  const files = [];
  const base = path.join(templateRoot, '.pi', 'multi-team');
  for (const rel of ['multi-team-config.yaml', 'sessions/.gitkeep', 'logs/.gitkeep']) {
    const full = path.join(base, rel);
    if (fs.existsSync(full)) files.push(full);
  }
  for (const dir of ['agents', 'skills', 'expertise']) {
    const fullDir = path.join(base, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const name of fs.readdirSync(fullDir).sort()) files.push(path.join(fullDir, name));
  }
  return files;
}

export function replaceMappedPaths(text, mapping) {
  let output = text;
  for (const [literal, role] of Object.entries(PATH_TOKENS)) {
    const replacement = `${mapping[role].replace(/\/$/, '')}/`;
    output = output.split(literal).join(replacement);
  }
  return output;
}

export function loadTemplate(templateRoot, analysis, selectedPaths) {
  const template = {};
  for (const full of templateFiles(templateRoot)) {
    const rel = path.relative(templateRoot, full).replace(/\\/g, '/');
    template[rel] = replaceMappedPaths(fs.readFileSync(full, 'utf8'), selectedPaths);
  }
  const justfilePath = path.join(templateRoot, 'justfile');
  if (fs.existsSync(justfilePath)) {
    template['justfile'] = fs.readFileSync(justfilePath, 'utf8');
  }
  template['.claude/settings.local.json'] = sanitizeClaudeSettings(analysis.root);
  template['.pi/multi-team/install-metadata.yaml'] = yaml.stringify({
    template_version: '0.2.0',
    installed_at: new Date().toISOString(),
    template_repo: templateRoot,
    target_repo: analysis.root,
    path_mapping: selectedPaths,
    framework_hints: analysis.frameworkHints,
  });
  return template;
}

export function splitFrontmatter(text) {
  if (!text.startsWith('---\n')) return [{}, text];
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return [{}, text];
  return [yaml.parse(match[1]) || {}, match[2].replace(/^\n+/, '')];
}

export function dumpFrontmatter(frontmatter, body) {
  return `---\n${yaml.stringify(frontmatter).trim()}\n---\n\n${body.trimEnd()}\n`;
}

function mergeUniqueList(a = [], b = []) {
  const out = [];
  for (const item of [...a, ...b]) {
    if (!out.some((entry) => JSON.stringify(entry) === JSON.stringify(item))) out.push(item);
  }
  return out;
}

function mergeDomains(templateDomains = [], targetDomains = []) {
  const out = templateDomains.map((item) => ({ ...item }));
  for (const domain of targetDomains) {
    const current = out.find((entry) => entry.path === domain.path);
    if (current) {
      Object.assign(current, domain, {
        read: Boolean(domain.read ?? current.read),
        upsert: Boolean(domain.upsert ?? current.upsert),
        delete: Boolean(domain.delete ?? current.delete),
      });
    } else {
      out.push({ ...domain });
    }
  }
  return out;
}

function mergeAgent(templateText, targetText) {
  const [templateFrontmatter, templateBody] = splitFrontmatter(templateText);
  const [targetFrontmatter, targetBody] = splitFrontmatter(targetText);
  const merged = { ...templateFrontmatter, ...Object.fromEntries(Object.entries(targetFrontmatter).filter(([k]) => !(k in templateFrontmatter))) };
  if (targetFrontmatter.model) merged.model = targetFrontmatter.model;
  merged.tools = mergeUniqueList(templateFrontmatter.tools || [], targetFrontmatter.tools || []);
  merged.skills = mergeUniqueList(templateFrontmatter.skills || [], targetFrontmatter.skills || []);
  merged.expertise = mergeUniqueList(templateFrontmatter.expertise || [], targetFrontmatter.expertise || []);
  merged.domain = mergeDomains(templateFrontmatter.domain || [], targetFrontmatter.domain || []);
  let body = templateBody.trimEnd();
  const preserved = targetBody.trim();
  if (preserved && preserved !== templateBody.trim() && !body.includes(preserved)) {
    body += '\n\n## Preserved Project Customizations\n\nThe installer preserved the previous project-specific prompt below so local guidance is not lost. Review and prune if it duplicates the refreshed template.\n\n';
    body += preserved;
  }
  return dumpFrontmatter(merged, body);
}

function mergeConfig(templateText, targetText) {
  const template = yaml.parse(templateText) || {};
  const target = yaml.parse(targetText) || {};
  const merged = { ...template, ...Object.fromEntries(Object.entries(target).filter(([k]) => !(k in template))) };
  merged.shared_context = mergeUniqueList(template.shared_context || [], target.shared_context || []);
  merged.paths = { ...(template.paths || {}), ...(target.paths || {}) };
  return yaml.stringify(merged);
}

function mergeJson(templateText, targetText) {
  const template = templateText.trim() ? JSON.parse(templateText) : {};
  const target = targetText.trim() ? JSON.parse(targetText) : {};
  const allow = mergeUniqueList(template.permissions?.allow || [], target.permissions?.allow || []);
  return JSON.stringify({ ...template, ...target, permissions: { ...(template.permissions || {}), ...(target.permissions || {}), allow } }, null, 2) + '\n';
}

function parseJustfile(text) {
  const lines = text.split(/\r?\n/);
  const preamble = [];
  const recipes = [];
  let current = null;

  for (const line of lines) {
    const recipeMatch = line.match(/^([a-zA-Z_][a-zA-Z0-9_-]*)\s*[^=]/);
    if (recipeMatch && !line.startsWith('set ') && !line.startsWith('export ') && !line.startsWith('#') && !line.startsWith(' ') && !line.startsWith('\t')) {
      if (current) recipes.push(current);
      current = { name: recipeMatch[1], lines: [line] };
    } else if (current && (line.startsWith('  ') || line.startsWith('\t') || line.trim() === '')) {
      current.lines.push(line);
    } else {
      if (current) {
        recipes.push(current);
        current = null;
      }
      preamble.push(line);
    }
  }
  if (current) recipes.push(current);

  // Trim trailing blank lines from each recipe
  for (const recipe of recipes) {
    while (recipe.lines.length > 1 && recipe.lines[recipe.lines.length - 1].trim() === '') {
      recipe.lines.pop();
    }
  }

  return { preamble, recipes };
}

function mergeJustfile(templateText, targetText) {
  const template = parseJustfile(templateText);
  const target = parseJustfile(targetText);
  const targetNames = new Set(target.recipes.map((r) => r.name));

  // Start with target preamble (preserves user's settings)
  const mergedPreamble = target.preamble.slice();

  // Add any preamble lines from template that aren't in target
  for (const line of template.preamble) {
    if (line.startsWith('set ') && !mergedPreamble.some((l) => l.startsWith(line.split(':=')[0]))) {
      mergedPreamble.push(line);
    }
  }

  // Keep all target recipes, then append new template recipes
  const mergedRecipes = [...target.recipes];
  for (const recipe of template.recipes) {
    if (!targetNames.has(recipe.name)) {
      mergedRecipes.push(recipe);
    }
  }

  // Reassemble
  const parts = [];
  const preambleText = mergedPreamble.join('\n').trimEnd();
  if (preambleText) parts.push(preambleText);
  for (const recipe of mergedRecipes) {
    parts.push(recipe.lines.join('\n'));
  }
  return parts.join('\n\n') + '\n';
}

export function buildConflicts(template, analysis) {
  const conflicts = [];
  for (const [relativePath, templateContent] of Object.entries(template).sort((a, b) => a[0].localeCompare(b[0]))) {
    const targetPath = path.join(analysis.root, relativePath);
    if (!fs.existsSync(targetPath)) {
      conflicts.push({ relativePath, action: 'merge', choices: ['merge', 'template'], mergedContent: templateContent, targetContent: '', templateContent, reason: 'New file — safe to create.' });
      continue;
    }
    const targetContent = fs.readFileSync(targetPath, 'utf8');
    let mergedContent = templateContent;
    let reason = 'Template refresh.';
    if (relativePath.endsWith('multi-team-config.yaml')) {
      mergedContent = mergeConfig(templateContent, targetContent);
      reason = 'Preserve shared_context and local path tweaks while refreshing the template config.';
    } else if (relativePath.endsWith('.md') && relativePath.includes('/agents/')) {
      mergedContent = mergeAgent(templateContent, targetContent);
      reason = 'Preserve local models, extra tools, extra domain entries, and prompt customizations.';
    } else if (relativePath.endsWith('settings.local.json')) {
      mergedContent = mergeJson(templateContent, targetContent);
      reason = 'Union Claude local permission rules while retargeting repo-specific Read() entries.';
    } else if (relativePath.endsWith('install-metadata.yaml')) {
      mergedContent = templateContent;
      reason = 'Refresh installer metadata/versioning.';
    } else if (relativePath === 'justfile') {
      mergedContent = mergeJustfile(templateContent, targetContent);
      reason = 'Merge template recipes into existing justfile, preserving local recipes and settings.';
    } else if (relativePath.endsWith('-mental-model.yaml')) {
      mergedContent = targetContent.trim() ? targetContent : templateContent;
      reason = 'Existing mental models are project state and should not be overwritten.';
    } else if (targetContent.trim()) {
      mergedContent = targetContent;
      reason = 'Keep user-edited content when present.';
    }
    let action = 'merge';
    if (mergedContent === targetContent) action = 'keep';
    else if (mergedContent === templateContent) action = 'template';
    conflicts.push({ relativePath, action, choices: ['merge', 'template', 'keep'], mergedContent, targetContent, templateContent, reason });
  }
  return conflicts;
}

export function cycleConflict(conflict) {
  const idx = conflict.choices.indexOf(conflict.action);
  conflict.action = conflict.choices[(idx + 1) % conflict.choices.length];
  return conflict.action;
}

export function selectedConflictContent(conflict) {
  if (conflict.action === 'keep') return conflict.targetContent;
  if (conflict.action === 'template') return conflict.templateContent;
  return conflict.mergedContent;
}

export function previewConflict(conflict) {
  const target = (conflict.targetContent || '').split(/\r?\n/);
  const result = (selectedConflictContent(conflict) || '').split(/\r?\n/);
  return [
    `FILE: ${conflict.relativePath}`,
    `ACTION: ${conflict.action}`,
    `REASON: ${conflict.reason}`,
    '--- CURRENT ---',
    ...target.slice(0, 20),
    '--- RESULT ---',
    ...result.slice(0, 40),
  ].join('\n');
}

export function applyConflicts(conflicts, analysis) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(analysis.root, '.pi', 'multi-team', '.installer-backups', timestamp);
  const logs = [];
  for (const conflict of conflicts) {
    const targetPath = path.join(analysis.root, conflict.relativePath);
    const next = selectedConflictContent(conflict);
    if (fs.existsSync(targetPath)) {
      const backupPath = path.join(backupRoot, conflict.relativePath);
      ensureDir(path.dirname(backupPath));
      fs.copyFileSync(targetPath, backupPath);
      logs.push(`backup ${conflict.relativePath} -> ${path.relative(analysis.root, backupPath)}`);
    }
    ensureDir(path.dirname(targetPath));
    fs.writeFileSync(targetPath, next, 'utf8');
    logs.push(`write ${conflict.relativePath} (${conflict.action})`);
  }
  return logs;
}

export function loadConfig(repoRoot) {
  const configPath = path.join(repoRoot, '.pi', 'multi-team', 'multi-team-config.yaml');
  return yaml.parse(fs.readFileSync(configPath, 'utf8'));
}

export function loadAgentDefinition(repoRoot, agentId) {
  const file = path.join(repoRoot, '.pi', 'multi-team', 'agents', `${agentId}.md`);
  const raw = fs.readFileSync(file, 'utf8');
  const [frontmatter, body] = splitFrontmatter(raw);
  return { id: agentId, file, raw, frontmatter, body };
}

function teamsBlock(config) {
  return yaml.stringify(config.teams || []).trim();
}

function membersBlock(config, agentId) {
  const team = (config.teams || []).find((entry) => {
    const leadPath = entry.lead?.path || '';
    return leadPath.endsWith(`/${agentId}.md`);
  });
  return team ? yaml.stringify(team.members || []).trim() : '[]';
}

function expertiseBlock(frontmatter) {
  return yaml.stringify(frontmatter.expertise || []).trim();
}

function skillsBlock(frontmatter) {
  return yaml.stringify(frontmatter.skills || []).trim();
}

export function renderAgentPrompt(repoRoot, agentId, sessionDir, conversationLog) {
  const config = loadConfig(repoRoot);
  const { frontmatter, body } = loadAgentDefinition(repoRoot, agentId);
  return body
    .replaceAll('{{SESSION_DIR}}', sessionDir)
    .replaceAll('{{CONVERSATION_LOG}}', conversationLog)
    .replaceAll('{{TEAMS_BLOCK}}', teamsBlock(config))
    .replaceAll('{{MEMBERS_BLOCK}}', membersBlock(config, agentId))
    .replaceAll('{{EXPERTISE_BLOCK}}', expertiseBlock(frontmatter))
    .replaceAll('{{SKILLS_BLOCK}}', skillsBlock(frontmatter));
}

export function agentSupportsDelegate(repoRoot, agentId) {
  const { frontmatter } = loadAgentDefinition(repoRoot, agentId);
  return (frontmatter.tools || []).includes('delegate');
}

export function agentTools(repoRoot, agentId) {
  const { frontmatter } = loadAgentDefinition(repoRoot, agentId);
  return (frontmatter.tools || []).filter((tool) => tool !== 'delegate').join(',');
}

export function resolveDelegateTarget(repoRoot, currentAgent, rawTarget) {
  const config = loadConfig(repoRoot);
  const target = rawTarget.trim().toLowerCase();
  if (currentAgent === 'orchestrator') {
    for (const team of config.teams || []) {
      const teamName = String(team['team-name'] || '').toLowerCase();
      const leadPath = String(team.lead?.path || '');
      const leadId = path.basename(leadPath, '.md').toLowerCase();
      const leadName = String(team.lead?.name || '').toLowerCase();
      if ([teamName, leadId, leadName].includes(target)) return leadId;
    }
  }
  const team = (config.teams || []).find((entry) => path.basename(String(entry.lead?.path || ''), '.md') === currentAgent);
  if (!team) throw new Error(`Agent ${currentAgent} cannot delegate to ${rawTarget}`);
  for (const member of team.members || []) {
    const memberId = path.basename(String(member.path || ''), '.md').toLowerCase();
    const memberName = String(member.name || '').toLowerCase();
    if ([memberId, memberName].includes(target)) return memberId;
  }
  throw new Error(`Unknown delegation target: ${rawTarget}`);
}

export function ensureRuntimePaths(repoRoot) {
  const runtimeRoot = path.join(repoRoot, '.pi', 'multi-team', 'runtime');
  const sessionDir = path.join(runtimeRoot, 'sessions');
  const logDir = path.join(runtimeRoot, 'logs');
  ensureDir(sessionDir);
  ensureDir(logDir);
  const conversationLog = path.join(logDir, `${Date.now()}-conversation.jsonl`);
  if (!fs.existsSync(conversationLog)) fs.writeFileSync(conversationLog, '', 'utf8');
  return { runtimeRoot, sessionDir, logDir, conversationLog };
}

export function appendConversationLog(logPath, entry) {
  fs.appendFileSync(logPath, JSON.stringify({ timestamp: new Date().toISOString(), ...entry }) + '\n', 'utf8');
}
