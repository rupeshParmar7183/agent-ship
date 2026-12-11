# How it works

## Roles

| Role | Does | May write | Default model |
|---|---|---|---|
| Coordinator (`/ship` command, runs in your main session) | runs the steps, calls the subagents, tracks status, commits | everything except secrets | your session model |
| `ship-tech-lead` | triages and plans | `work/plan.md` only | Sonnet first, Opus for the FULL plan |
| `ship-developer` | implements one ticket with tests | source, tests, `work/dev-notes.md` | Sonnet |
| `ship-senior-dev` | reviews the diff (FULL lane only) | `work/review.md` only; read-only shell | Sonnet, Opus for HIGH risk |
| `ship-tester` | writes tests from the acceptance criteria, runs checks | test files, `work/test-report.md` | Sonnet |

The coordinator is a command, not a subagent, because Claude Code subagents cannot start other subagents.

## Flow

1. **Triage.** The tech lead (cheap model) writes a draft plan with `Lane`, tickets and a `Files:` line per ticket.
2. **Risk check.** `risk-check.mjs` reads the `Files:` lines and applies the sensitive-path rules. It can force FULL and decides the reviewer's model.
3. **SMALL lane:** build, then test. **FULL lane:** the tech lead refines the plan on the strong model, you approve it, then each ticket goes developer, reviewer (max 2 rounds), commit; then the tester runs.
4. **Escape hatches.** The developer writes `ESCALATE:` (bigger than planned) or `STUCK:` (same error after 3 attempts) and stops; the coordinator re-triages once or asks you. A failing test run gets one developer fix and one re-test, then stops.
5. **Wrap-up.** Summary, branch name, and a reminder to review the diff. Nothing is pushed or merged.

## Handoff files (`work/`, gitignored)

`plan.md`, `dev-notes.md`, `review.md`, `test-report.md`, `status.json`, `logs/`. The tester deliberately does not read `dev-notes.md`, so its tests come from the acceptance criteria alone.

## Enforcement

Hooks registered in `.claude/settings.json` (or the plugin's `hooks.json`):

- `guard-files` (PreToolUse on Edit/Write): per-role file limits, secrets, lockfiles, `.claude/`.
- `guard-bash` (PreToolUse on Bash): destructive commands, state-changing git for subagents, migrations/seeds, `.env`, reviewer read-only allowlist.
- `verify-developer` (SubagentStop for the developer): runs the `typecheck` check for the changed workspaces; sends the developer back up to 2 times.

Hooks identify the calling subagent from the `agent_type` field and normalize plugin-scoped names such as `agent-ship:ship-tester`.

## Planning and tickets

For work bigger than one task, `/ship-plan` slices a request into an initiative with numbered requirements and ordered tickets (planner role, strong model, you approve). A script validates and lints the slice before anything is stored. `/ship T-003` then builds one ticket: the ticket's criteria are the spec, its baseline commit is the review base, and the build stops at `built`. See [TICKETS.md](TICKETS.md).

## Other tools

Outside Claude Code the same stages run as one agent playing each role in turn (`.claude/ship/portable/`), and `verify.mjs` checks the real git changes after each step instead of hooks blocking actions beforehand. Details and verification status: [TOOLS.md](TOOLS.md).

## Cost controls

Cheap triage, a strong model only for FULL plans and HIGH-risk review, `run-quiet` log trimming, `maxTurns` limits per agent, the `STUCK:` stop rule, and on-demand project skills instead of long always-on instructions.

## Status board

`status.mjs` writes `work/status.json` atomically. `board.mjs` serves one static page and that JSON on `127.0.0.1` only, with no dependencies. `--demo` shows sample data.

## Parallel tasks

Start each task in its own worktree session (`claude --worktree <name>`); each has its own `work/` folder. Do not use `isolation: worktree` on these subagents: it branches from your default branch and would lose earlier tickets.

## Limits

- Claude Code only for the subagent flow. Other tools can use `AGENTS.md`, the scripts, and the prompts by hand.
- The risk check sees only the files the plan lists. The developer's `ESCALATE:` rule is the backstop.
- Guards are pattern-based heuristics.
