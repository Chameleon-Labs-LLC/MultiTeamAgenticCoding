import type { ExtensionContext } from '@mariozechner/pi-coding-agent';

type Theme = ExtensionContext['ui']['theme'];

export interface DashboardEntry {
  agent: string;
  status: 'idle' | 'running' | 'done' | 'error';
  details?: string;
}

export interface DashboardSection {
  title: string;
  lines: string[];
}

export interface DashboardState {
  title: string;
  subtitle: string;
  entries: DashboardEntry[];
  recent: string[];
  sections?: DashboardSection[];
}

export function renderDashboard(state: DashboardState, theme: Theme): string[] {
  const lines: string[] = [];
  lines.push(theme.fg('accent', theme.bold(state.title)));
  lines.push(theme.fg('dim', state.subtitle));
  lines.push('');
  for (const section of state.sections || []) {
    lines.push(theme.bold(section.title));
    for (const line of section.lines) lines.push(line);
    lines.push('');
  }
  if (state.entries.length) {
    lines.push(theme.bold('Activity'));
    for (const entry of state.entries) {
      const color = entry.status === 'done' ? 'success' : entry.status === 'running' ? 'warning' : entry.status === 'error' ? 'error' : 'dim';
      const icon = entry.status === 'done' ? '✓' : entry.status === 'running' ? '…' : entry.status === 'error' ? '✗' : '○';
      lines.push(`${theme.fg(color, icon)} ${entry.agent.padEnd(20)} ${entry.details || entry.status}`);
    }
  }
  if (state.recent.length) {
    lines.push('');
    lines.push(theme.bold('Recent'));
    for (const line of state.recent.slice(-6)) lines.push(`• ${line}`);
  }
  return lines.slice(0, 40);
}
