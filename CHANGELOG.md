# Changelog

## 0.2.1

- `run-quiet` and the typecheck hook now write stdout and stderr to one stream, so lines keep their real order and a test runner's summary stays at the end of the tail. ANSI colors are stripped and colors are disabled in the child process (`NO_COLOR`, `FORCE_COLOR=0`, `CI=true`).

## 0.2.0

- New config keys `triage.notes` and `review.notes`: project-specific rules rendered into the triage skill and the reviewer's checklist. Found while migrating a real repository (InLeet) onto agent-ship.

## 0.1.0

First version.

- `/ship` coordinator with tech-lead, developer, senior-dev and tester agents (Claude Code).
- Config-driven: package manager, workspaces and `typecheck`/`test`/`lint`/`build` checks are auto-detected and overridable in `.claude/ship.config.json`.
- Guard hooks for role file limits, risky commands and a typecheck before the developer finishes.
- `risk-check` forces the FULL lane for sensitive paths and selects the reviewer model.
- `run-quiet` keeps check output short; `status` + `board` give a live task board.
- Installer CLI (`init`, `update`, `doctor`, `config`, `board`, `uninstall`) and a Claude Code plugin/marketplace build.
- Shared rules block in `AGENTS.md` for other AI tools.
