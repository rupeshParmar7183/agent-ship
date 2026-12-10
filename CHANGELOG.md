# Changelog

## 0.3.0

Works with other AI tools (see docs/TOOLS.md).

- `init --tools claude,copilot,cursor,gemini,codex,generic|all`: native entry points per tool (Copilot prompt file and custom agents, Cursor rule and command, Gemini CLI command, Codex skill) on top of a tool-independent core: single-agent role prompts and `/ship` procedure under `.claude/ship/portable/`. The choice is saved in the config and kept by `update`; deselecting a tool removes its files.
- `agent-ship verify` (and `.claude/ship/verify.mjs`): checks the actual git changes against the rules for any tool: secrets, tracked handoff files, hand-edited lockfiles, workflow tampering, role limits (tester edits tests only; tech lead and reviewer change nothing), and the risk of the real change. Exit codes 0/1/2/3, `--base` for CI.
- `init --ci github`: a pull-request check that runs `verify`, so changes from any tool (including the Copilot cloud agent) are checked.
- Shared rules are written to `.github/copilot-instructions.md` and `GEMINI.md` as managed blocks that keep your own text.
- Entry-point formats for non-Claude tools come from secondary sources and are NOT verified against the vendors' documentation or run in the real tools.

## 0.2.3

- Reviewer guard: `cd` and `which` are allowed (found when a real reviewer ran `cd <dir> && cat ...` and was blocked three times). Anything chained after `cd` is still checked command by command.

## 0.2.2

Found by running a real FULL-lane `/ship` task on a real repository.

- Reviewer guard: no more false positives on read-only commands. Command splitting is now quote-aware (`grep "a\\|b"` is one command), `echo`/`printf`/`sort`/`uniq`/`cut`/`tr`/`diff`/`stat` are allowed, `git branch` is allowed for listing, and more read-only git subcommands are allowed. Command substitution (`$(...)`, backticks) is now refused for the reviewer.
- Changelog guidance no longer contradicts itself: the developer adds a changelog row only when the plan's "Docs to update" lists it, the planner is told when to list it, and the reviewer checks the plan's docs list. This removes a pointless review round on trivial changes.
- Marketplace description and plugin author added (both manifests now validate without warnings).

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
