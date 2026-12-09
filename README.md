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

## Other AI tools

The `/ship` flow, subagents and hooks are **Claude Code only**. What carries over:

- `AGENTS.md` (the installer writes a managed rules block). Many tools read it; Claude Code reads it when there is no `CLAUDE.md`, so the installer adds an `@AGENTS.md` import to an existing `CLAUDE.md`.
- The helper scripts in `.claude/ship/` are plain Node and run in any tool that can run shell commands.
- The role prompts in `.claude/agents/` can be pasted into other tools by hand.

## Commands

| Command | |
|---|---|
| `agent-ship init` / `update` | install or refresh managed files; files you edited are left alone (`--force` overwrites) |
| `agent-ship doctor` | verify the install |
| `agent-ship config` | print the resolved configuration |
| `agent-ship board` | live status board (`--port N`, `--demo`) |
| `agent-ship uninstall` | remove what was installed; keeps your config and `work/` |

Options: `--dir <path>`, `--no-agents-md`, `--no-claude-md`.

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
