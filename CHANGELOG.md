# Changelog

## 0.1.0

First version.

- `/ship` coordinator with tech-lead, developer, senior-dev and tester agents (Claude Code).
- Config-driven: package manager, workspaces and `typecheck`/`test`/`lint`/`build` checks are auto-detected and overridable in `.claude/ship.config.json`.
- Guard hooks for role file limits, risky commands and a typecheck before the developer finishes.
- `risk-check` forces the FULL lane for sensitive paths and selects the reviewer model.
- `run-quiet` keeps check output short; `status` + `board` give a live task board.
- Installer CLI (`init`, `update`, `doctor`, `config`, `board`, `uninstall`) and a Claude Code plugin/marketplace build.
- Shared rules block in `AGENTS.md` for other AI tools.
