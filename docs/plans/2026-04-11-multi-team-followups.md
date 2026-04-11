# Multi-Team Follow-ups

## Deferred items

1. **Section-aware prompt merging**
   - Current installer preserves local prompt customizations by appending them under `Preserved Project Customizations`.
   - Future improvement: semantic merge by prompt sections (`Purpose`, `Instructions`, `Members`, etc.) so local edits land in the right place instead of being appended wholesale.

2. **Richer Pi-native keyboard TUI**
   - Current Pi-native dashboards are widget-based control rooms.
   - Future improvement: if Pi's extension API exposes direct keyboard/pane primitives, add pane maximization and explicit agent switching shortcuts.

3. **Extra specialist roles beyond the base 10**
   - DevOps / Infra
   - Data / ML
   - Database / Migrations
   - Release / CI maintainer

These are intentionally deferred until the core installer + orchestration flow settles.
