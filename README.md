# agent-ship

A staged AI coding workflow for [Claude Code](https://code.claude.com): a **tech lead** triages and plans, a **developer** builds, a **senior dev** reviews risky work, and a **tester** verifies it independently. Guard hooks enforce the role limits, a risk check keeps cheap triage honest, and a small live board shows where each task is.

```
/ship <task>  ->  triage (cheap model)  ->  risk check (script)
                    SMALL: build -> test
                    FULL : plan (strong model) -> you approve -> build -> review -> test
```

> **Status: v0.1.** The scripts, hooks, installer and plugin build are covered by automated tests (`npm test`). A full `/ship` run inside a live Claude Code session has not been verified yet, so try it on a throwaway task first.

## Why

- **Separate roles, separate context.** The reviewer and tester do not inherit the developer's reasoning, so they catch different mistakes.
- **Rules that are enforced, not requested.** Hooks block off-role edits, risky git/database commands and `.env` access. A typecheck runs before the developer may finish.
- **Pay for strong models only when it matters.** Triage runs on a cheap model. A script (`risk-check`) forces the FULL lane when the plan touches auth, migrations, CI, dependencies, secrets or payments. Opus-class review is used only for HIGH-risk changes.
- **Short logs.** Checks run through `run-quiet`, which prints a short tail and saves the full log.
- **A tiny board.** `agent-ship board` shows lane, stage, tickets and activity for the current task.

## Install

Requires Node 18+ and Claude Code. Run in your project root.

**Option A: installer (recommended).** Copies the workflow into your project so it is versioned with your code.

```bash
npx github:rupeshParmar7183/agent-ship init
```

For a private repo this uses your git credentials. Or clone it and run it directly:

```bash
git clone https://github.com/rupeshParmar7183/agent-ship.git
node agent-ship/bin/agent-ship.mjs init --dir /path/to/your/project
```

It detects your package manager, workspaces and `typecheck` / `test` / `lint` / `build` scripts, writes `.claude/ship.config.json`, and installs:

| Path | What |
|---|---|
| `.claude/agents/ship-*.md` | the four roles |
| `.claude/commands/ship.md` | the `/ship` coordinator |
| `.claude/skills/ship-triage/` | SMALL vs FULL rules |
| `.claude/ship/` | hooks, risk check, quiet runner, status board |
| `.claude/settings.json` | guard hooks (merged with yours) |
| `AGENTS.md` | shared rules block, readable by other AI tools |

**Option B: Claude Code plugin** (experimental). Config is auto-detected at run time.

```text
/plugin marketplace add rupeshParmar7183/agent-ship
/plugin install agent-ship@agent-ship
```

Then:

```bash
npx github:rupeshParmar7183/agent-ship doctor     # check the install
```

## Use

In Claude Code:

```text
/ship fix the empty-email validation on signup
/ship add password reset --full
```

- Add `--small` or `--full` to override the lane (`--small` is ignored for HIGH-risk changes).
- FULL tasks stop for your approval after the plan.
- The workflow commits to a `ship/<slug>` branch and never pushes or merges. You review the diff.
- Watch progress: `npx github:rupeshParmar7183/agent-ship board` (or `agent-ship board` if installed globally), then open http://localhost:4173.

## Configure

`.claude/ship.config.json` is yours to edit. The most common changes:

```json
{
  "changelog": "docs/CHANGELOG.md",
  "checks": { "test": { "_": "make test", "api": "make test-api" }, "build": false },
  "risk": {
    "maxSmallFiles": 3,
    "extraSensitive": [{ "pattern": "(^|/)ledger/", "reason": "financial ledger" }]
  },
  "guards": {
    "extraBlockedForAll": [{ "pattern": "terraform\\s+apply", "reason": "infra changes need a human" }]
  }
}
```

See [docs/CONFIG.md](docs/CONFIG.md) for every option and [docs/HOW-IT-WORKS.md](docs/HOW-IT-WORKS.md) for the design.

## Add your own project skills

Put recipes in `.claude/skills/<name>/SKILL.md` ("how we add an API endpoint", "how we write migrations"). The tech lead lists the ones that apply in the plan, and the developer loads them on demand. This keeps the always-on instructions short.

## Plan big work, track it, and learn from it

For anything bigger than one task, slice it once into small tickets that live in your repository:

```text
/ship-plan <big request>        planner slices it into numbered requirements and ordered tickets; you approve
/ship --next                    build the next ready ticket (or /ship T-003)
agent-ship tickets next         what is in progress, what waits for you, what is ready
agent-ship tickets mark T-003 done     you review, then mark it done (a build stops at "built")
/ship-retro <initiative>        review the evidence and turn lessons into config rules
```

A request that mixes independent goals gets `Lane: SPLIT`, and `/ship` stops with a suggestion to plan it first. Every requirement is traced to a ticket, wording is linted, and tickets record a baseline commit so reviews diff from the right place. See [docs/TICKETS.md](docs/TICKETS.md). The ideas are adapted from [BMad Method](https://github.com/bmad-code-org/BMAD-METHOD) (MIT); this is a much smaller, tool-independent version.

`agent-ship scan` looks at your repository and suggests configuration (which paths are already sensitive, which very large files deserve a triage rule). Personal overrides go in `.claude/ship.config.local.json` (gitignored).

## Other AI tools (Copilot, Cursor, Gemini CLI, Codex, any chat)

The workflow has a tool-independent core, and `--tools` adds native entry points for each tool:

```bash
npx github:rupeshParmar7183/agent-ship init --tools claude,copilot       # pick the tools you use (or: all)
npx github:rupeshParmar7183/agent-ship init --tools all --ci github      # plus a pull-request check for any tool
```

Outside Claude Code there are no subagents or live hooks, so one agent plays each role in turn and **`agent-ship verify`** checks the real git changes after every step (and in CI). That is weaker than Claude Code's independent contexts and blocking hooks, and the entry-point formats for Copilot, Cursor, Gemini CLI and Codex are not yet verified in the real tools. Read [docs/TOOLS.md](docs/TOOLS.md) for exactly what each tool gets and what is verified.

## Commands

| Command | |
|---|---|
| `agent-ship init` / `update` | install or refresh managed files; files you edited are left alone (`--force` overwrites) |
| `agent-ship doctor` | verify the install |
| `agent-ship config` | print the resolved configuration |
| `agent-ship tickets <cmd>` | persistent tickets: `next`, `status`, `show`, `mark`, `trace`, `lint`, `add`, `import` |
| `agent-ship scan` | suggest configuration from the repository |
| `agent-ship verify` | check the actual git changes against the rules, for any tool (`--role`, `--base`, `--fail-on-risk`) |
| `agent-ship board` | live status board (`--port N`, `--demo`) |
| `agent-ship uninstall` | remove what was installed; keeps your config and `work/` |

Options: `--dir <path>`, `--tools <list>`, `--ci github`, `--no-agents-md`, `--no-claude-md`.

## Safety notes

- Hooks and check commands run on your machine. Read [SECURITY.md](SECURITY.md) before installing in a repo you do not control.
- The guards are guardrails against agent mistakes, not a security sandbox.
- `agent-ship init` edits `.claude/settings.json`, `.gitignore`, `AGENTS.md` and (to add one import line) an existing `CLAUDE.md`. Review the diff before committing.

## Development

```bash
npm test               # node --test: config, guards, tools, installer, plugin
npm run build:plugin   # regenerate plugins/agent-ship and the marketplace manifest
```

## License

MIT, see [LICENSE](LICENSE).
