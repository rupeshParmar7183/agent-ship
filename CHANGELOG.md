# Changelog

## 0.4.0

Plan, track and learn (ideas adapted from BMad Method; see docs/TICKETS.md).

- **Persistent tickets** in the repository (`docs/ship/<initiative>/`): statuses, dependencies, `next`, `status`, `mark`, `show`, `trace`, `lint`, `add`, `import` (`agent-ship tickets ...`). A build stops at `built`; only a human marks `done`. A baseline commit is recorded when work starts.
- **`/ship-plan`**: a planner slices a big request into numbered requirements (EARS style) and small ordered tickets. The slice is validated by a script (coverage, dependencies, cycles, criteria) and linted before anything is stored, and stored only after you approve.
- **`/ship T-003` and `/ship --next`**: build a stored ticket; its acceptance criteria are the spec, and the review diffs from its baseline.
- **`Lane: SPLIT`**: a request with several independent goals, or too big for one ticket (`risk.maxFiles`), stops with a suggestion to run `/ship-plan`.
- **`/ship-retro`**: reads tickets, logs and diffs, writes a retrospective and proposes config rules you approve one by one.
- **`agent-ship scan`**: suggests configuration from the repository (sensitive paths already covered, very large files worth a triage rule).
- `risk-check` rates each ticket separately (`tickets` list with `risk` and `senior_model`), so only a sensitive ticket is reviewed by the strong model.
- The spec lint treats ALL-CAPS names (an enum value such as `EASY`) and `code spans` as names, not vague words (found in a live planning run).
- Reviewer lenses for edge cases and verification gaps; personal config overrides (`.claude/ship.config.local.json`); the planning commands, planner role and ticket tools for every supported AI tool.
- Not included: BMad's persona cast, document templates, optional modules and unattended multi-ticket loop.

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
