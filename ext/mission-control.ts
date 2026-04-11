import { Key, matchesKey, truncateToWidth, visibleWidth, type Component, type Theme, type TUI } from '@mariozechner/pi-tui';

interface MissionControlOptions {
  currentAgent: string;
  modelLabel: string;
  shortcuts: string[];
  launchItems: Array<{ label: string; prompt: string }>;
  teams: Array<{ name: string; lead: string; members: string[] }>;
  recent: () => string[];
  onClose: (action?: string) => void;
}

export class MissionControlOverlay implements Component {
  private tabIndex = 0;
  private selectedIndex = 0;
  private readonly tabs = ['Launch', 'Teams', 'Recent', 'Shortcuts'];

  constructor(
    private readonly _tui: TUI,
    private readonly theme: Theme,
    private readonly options: MissionControlOptions,
  ) {}

  invalidate(): void {}

  handleInput(data: string): void {
    if (matchesKey(data, Key.escape) || matchesKey(data, 'q')) {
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
    if (matchesKey(data, '4')) { this.tabIndex = 3; this.selectedIndex = 0; return; }
    const maxItems = this.tabIndex === 0
      ? this.options.launchItems.length
      : this.tabIndex === 1
        ? this.options.teams.length
        : this.tabIndex === 2
          ? Math.max(1, this.options.recent().length)
          : this.options.shortcuts.length;
    if (matchesKey(data, Key.up)) this.selectedIndex = (this.selectedIndex - 1 + Math.max(1, maxItems)) % Math.max(1, maxItems);
    if (matchesKey(data, Key.down)) this.selectedIndex = (this.selectedIndex + 1) % Math.max(1, maxItems);
    if (matchesKey(data, Key.enter) && this.tabIndex === 0) {
      const item = this.options.launchItems[this.selectedIndex] || this.options.launchItems[0];
      this.options.onClose(item?.prompt);
    }
  }

  private highlight(text: string, active: boolean): string {
    return active ? `[7m${text}[27m` : text;
  }

  render(width: number): string[] {
    const contentWidth = Math.max(30, width - 4);
    const body: string[] = [];
    const title = this.theme.fg('accent', this.theme.bold('Mission Control'));
    body.push(title);
    body.push(this.theme.fg('dim', `Agent ${this.options.currentAgent} • ${this.options.modelLabel}`));
    body.push('');
    const tabs = this.tabs.map((tab, index) => this.highlight(` ${index + 1}:${tab} `, index === this.tabIndex)).join(' ');
    body.push(truncateToWidth(tabs, contentWidth));
    body.push('');

    if (this.tabIndex === 0) {
      body.push(this.theme.bold('Launch'));
      this.options.launchItems.forEach((item, idx) => {
        body.push(truncateToWidth(this.highlight(` ${item.label}`, idx === this.selectedIndex), contentWidth));
      });
      body.push('');
      const current = this.options.launchItems[this.selectedIndex] || this.options.launchItems[0];
      if (current) {
        body.push(this.theme.bold('Selected action'));
        body.push(truncateToWidth(current.prompt, contentWidth));
        body.push(truncateToWidth(this.theme.fg('dim', 'Press Enter to send this as the next user message.'), contentWidth));
      }
    }

    if (this.tabIndex === 1) {
      body.push(this.theme.bold('Teams'));
      this.options.teams.forEach((team, idx) => {
        body.push(truncateToWidth(this.highlight(` ${team.name} — lead ${team.lead}`, idx === this.selectedIndex), contentWidth));
      });
      body.push('');
      const team = this.options.teams[this.selectedIndex] || this.options.teams[0];
      if (team) {
        body.push(this.theme.bold(`Focus: ${team.name}`));
        body.push(truncateToWidth(`Lead: ${team.lead}`, contentWidth));
        for (const member of team.members) body.push(truncateToWidth(`• ${member}`, contentWidth));
      }
    }

    if (this.tabIndex === 2) {
      body.push(this.theme.bold('Recent'));
      for (const item of this.options.recent().slice(-10)) body.push(truncateToWidth(`• ${item}`, contentWidth));
    }

    if (this.tabIndex === 3) {
      body.push(this.theme.bold('Shortcuts'));
      this.options.shortcuts.forEach((shortcut, idx) => {
        body.push(truncateToWidth(this.highlight(` ${shortcut}`, idx === this.selectedIndex), contentWidth));
      });
      body.push('');
      body.push(truncateToWidth(this.theme.fg('dim', 'Enter launches selected action on the Launch tab.'), contentWidth));
    }

    body.push('');
    body.push(truncateToWidth(this.theme.fg('dim', 'Controls: Tab/←/→ switch tabs • ↑/↓ move • Enter launch • Esc/q close'), contentWidth));

    const targetBodyRows = 24;
    while (body.length < targetBodyRows) body.push('');

    const top = this.theme.fg('accent', `┌${'─'.repeat(contentWidth + 2)}┐`);
    const bottom = this.theme.fg('accent', `└${'─'.repeat(contentWidth + 2)}┘`);
    const framed = body.map((line) => {
      const truncated = truncateToWidth(line, contentWidth);
      const padding = ' '.repeat(Math.max(0, contentWidth - visibleWidth(truncated)));
      return this.theme.fg('accent', '│') + ' ' + truncated + padding + ' ' + this.theme.fg('accent', '│');
    });
    return [top, ...framed, bottom];
  }
}
