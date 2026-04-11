import { Key, matchesKey, type Component, type Theme, type TUI } from '@mariozechner/pi-tui';

interface MissionControlOptions {
  currentAgent: string;
  modelLabel: string;
  shortcuts: string[];
  teams: Array<{ name: string; lead: string; members: string[] }>;
  recent: () => string[];
  onClose: () => void;
}

export class MissionControlOverlay implements Component {
  private tabIndex = 0;
  private selectedIndex = 0;
  private readonly tabs = ['Overview', 'Teams', 'Shortcuts'];

  constructor(
    private readonly _tui: TUI,
    private readonly theme: Theme,
    private readonly options: MissionControlOptions,
  ) {}

  invalidate(): void {}

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, 'q') || matchesKey(data, Key.enter)) {
      this.options.onClose();
      return;
    }
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.right)) {
      this.tabIndex = (this.tabIndex + 1) % this.tabs.length;
      this.selectedIndex = 0;
      return;
    }
    if (matchesKey(data, Key.left)) {
      this.tabIndex = (this.tabIndex - 1 + this.tabs.length) % this.tabs.length;
      this.selectedIndex = 0;
      return;
    }
    if (matchesKey(data, '1')) { this.tabIndex = 0; this.selectedIndex = 0; return; }
    if (matchesKey(data, '2')) { this.tabIndex = 1; this.selectedIndex = 0; return; }
    if (matchesKey(data, '3')) { this.tabIndex = 2; this.selectedIndex = 0; return; }
    const maxItems = this.tabIndex === 1 ? this.options.teams.length : this.tabIndex === 2 ? this.options.shortcuts.length : 3;
    if (matchesKey(data, Key.up)) this.selectedIndex = (this.selectedIndex - 1 + Math.max(1, maxItems)) % Math.max(1, maxItems);
    if (matchesKey(data, Key.down)) this.selectedIndex = (this.selectedIndex + 1) % Math.max(1, maxItems);
  }

  private highlight(text: string, active: boolean): string {
    return active ? `[7m${text}[27m` : text;
  }

  render(width: number): string[] {
    const lines: string[] = [];
    const title = this.theme.fg('accent', this.theme.bold('Mission Control'));
    lines.push(title);
    lines.push(this.theme.fg('dim', `Agent ${this.options.currentAgent} • ${this.options.modelLabel}`));
    lines.push('');
    const tabs = this.tabs.map((tab, index) => this.highlight(` ${index + 1}:${tab} `, index == this.tabIndex)).join(' ');
    lines.push(tabs.slice(0, width));
    lines.push('');

    if (this.tabIndex === 0) {
      const overview = [
        'This overlay is keyboard-driven.',
        'Use Left/Right or Tab to switch sections.',
        'Use Up/Down inside lists.',
      ];
      overview.forEach((line, idx) => lines.push(this.highlight(` ${line}`, idx === this.selectedIndex)));
      lines.push('');
      lines.push(this.theme.bold('Recent activity'));
      for (const item of this.options.recent().slice(-6)) lines.push(`• ${item}`.slice(0, width));
    }

    if (this.tabIndex === 1) {
      lines.push(this.theme.bold('Teams'));
      this.options.teams.forEach((team, idx) => {
        lines.push(this.highlight(` ${team.name} — lead ${team.lead}`, idx === this.selectedIndex).slice(0, width));
      });
      lines.push('');
      const team = this.options.teams[this.selectedIndex] || this.options.teams[0];
      if (team) {
        lines.push(this.theme.bold(`Focus: ${team.name}`));
        lines.push(`Lead: ${team.lead}`.slice(0, width));
        for (const member of team.members) lines.push(`• ${member}`.slice(0, width));
      }
    }

    if (this.tabIndex === 2) {
      lines.push(this.theme.bold('Shortcuts'));
      this.options.shortcuts.forEach((shortcut, idx) => {
        lines.push(this.highlight(` ${shortcut}`, idx === this.selectedIndex).slice(0, width));
      });
      lines.push('');
      lines.push(this.theme.fg('dim', 'Press Enter, Esc, or q to close.'));
    }

    lines.push('');
    lines.push(this.theme.fg('dim', 'Controls: Tab/←/→ switch tabs • ↑/↓ move • Enter/Esc/q close').slice(0, width));
    return lines.slice(0, 18);
  }
}
