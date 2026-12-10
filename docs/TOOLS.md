# Using agent-ship with other AI tools

agent-ship works in two layers.

1. **A tool-independent core** that any agent able to read files and run shell commands can use:
   - role prompts and a single-agent `/ship` procedure (`.claude/ship/portable/`)
   - helper scripts in `.claude/ship/`: `risk-check`, `run-quiet`, `status`, `board`, and `verify`
   - a shared rules block (in `AGENTS.md` and, per tool, the tool's own instruction file)
2. **Thin native entry points** per tool, so the workflow appears where that tool looks for commands and agents.

```bash
npx github:rupeshParmar7183/agent-ship init --tools claude,copilot,cursor,gemini,codex   # pick the ones you use
npx github:rupeshParmar7183/agent-ship init --tools all --ci github                       # everything, plus a PR check
```

The choice is saved in `.claude/ship.config.json` (`"tools"`), so `update` keeps it. Change it by running `init --tools ...` again: entry points of deselected tools are removed (unless you edited them). The runtime always lives in `.claude/ship/`, whatever tools you use.

## What each tool gets

| Tool | Entry points installed | Rules file | Run it with |
|---|---|---|---|
| **Claude Code** | `.claude/agents/ship-*.md` (real subagents), `.claude/commands/ship.md`, skill, guard hooks | `AGENTS.md` (+ import in `CLAUDE.md`) | `/ship <task>` |
| **GitHub Copilot** | `.github/prompts/ship.prompt.md`, `.github/agents/ship-*.agent.md` | `.github/copilot-instructions.md` (+ `AGENTS.md`) | the `/ship` prompt in agent mode, or pick a `ship-*` agent |
| **Cursor** | `.cursor/commands/ship.md`, `.cursor/rules/agent-ship.mdc` (always on) | the rule file (+ `AGENTS.md`) | `/ship` in chat |
| **Gemini CLI** | `.gemini/commands/ship.toml` | `GEMINI.md` | `/commands reload`, then `/ship <task>` |
| **OpenAI Codex** | `.agents/skills/ship/SKILL.md` | `AGENTS.md` | ask it to use the `ship` skill |
| **generic** | `.claude/ship/portable/ship.md` and `roles/` only | `AGENTS.md` | paste the file and your task into any chat tool |

## How other tools differ from Claude Code

| | Claude Code | The other tools |
|---|---|---|
| Roles | four real subagents, each with its own clean context | **one agent plays each role in turn** (the procedure says which files to read per role) |
| Independence of the tester and reviewer | enforced by separate contexts | by instruction only. Start the tester in a fresh chat if you can |
| Per-step model choice (cheap triage, strong reviewer) | automatic | only if the tool lets you switch models; otherwise one model for all steps |
| Rule enforcement | hooks block bad actions **before** they happen | **`agent-ship verify` checks after each step** (the procedure runs it), plus optional CI |
| Status board | updated by the coordinator | updated by the same `status.mjs` calls in the procedure |

## The safety net that works in every tool: `verify`

Hooks are Claude Code specific, so for other tools the rules are checked against the **actual git changes**:

```bash
node .claude/ship/verify.mjs --role tester          # what did the tester just change?
node .claude/ship/verify.mjs --base origin/main     # a whole branch or pull request
node .claude/ship/verify.mjs --fail-on-risk HIGH    # exit 3 if sensitive paths changed (for CI)
```

It flags secrets files, tracked `work/` files, hand-edited lockfiles, edits to the workflow files, and role limits (the tester changes only tests; the tech lead and reviewer change no tracked files). It also reports the **risk of the actual change** (HIGH for auth, schema, CI, dependencies, secrets and your own sensitive paths). Exit codes: 0 ok, 1 violations, 2 cannot run, 3 risk threshold reached.

Add it where it protects you most:
- **Per step:** the portable procedure runs `verify --role <role>` after every role.
- **Pull requests:** `agent-ship init --ci github` adds `.github/workflows/agent-ship-verify.yml`. This also covers PRs opened by the Copilot cloud agent or anyone else.
- **Every commit (local):** `printf '#!/bin/sh\nnode .claude/ship/verify.mjs || exit 1\n' > .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit`

**Observed in that live run:** the tester briefly ran `git stash` and `git checkout HEAD~1` to compare a build with the base and then restored everything. Claude Code's hooks would have blocked that. Without hooks it is an instruction only, and `verify` cannot see a change that was undone. The tester and developer prompts now forbid it explicitly.

Limits: it sees changes only after they happen, it cannot see the gitignored `work/` files, and it cannot tell that a migration was *applied* or a seed was *run*. Those stay instruction-only outside Claude Code.

## Verification status (read this)

| Tool | Status |
|---|---|
| Claude Code | **Verified live** on a real repository, in both lanes (see the README). |
| Portable procedure | **Run live** as a single agent with subagents disabled and no hooks, on the same small task as an earlier Claude Code subagent run: it finished in 75 s for about $0.21 (the subagent run took 141 s and about $0.35), announced each role, ran `verify` after each, committed on its own branch and the tester reported PASS. One run each, so treat the numbers as an anecdote. |
| `verify` | Covered by automated tests on real temporary git repositories. |
| Copilot, Cursor, Gemini CLI, Codex | **File formats and locations are not verified against the vendors' own documentation and have not been run inside the real tools.** They come from search results and third-party guides, because the vendors' documentation sites were not reachable when this was written. The generated files are checked for structural validity (YAML frontmatter, TOML, no placeholders) by tests. |

Known uncertainties to check first if an entry point does not appear:
- **Copilot:** prompt-file frontmatter fields differ between sources (`description`; some mention `mode` or `agent`); only `description` is used here. Custom agents use only `name` and `description`, so they get all tools. Copilot has its own hooks format (it differs between the CLI and VS Code), which is **not generated** until it is verified.
- **Cursor:** custom commands are reported not to work in Cursor Cloud and possibly the CLI. Commands are plain Markdown without frontmatter.
- **Gemini CLI:** command arguments use `{{args}}`; run `/commands reload` after installing.
- **Codex:** the `.agents/skills/` location comes from a third-party guide and is the least certain entry point. `AGENTS.md` is the dependable part.

If a format is wrong, the fix is one function in `src/adapters.mjs` plus its test. Please report it.

## Choosing your setup

- **Claude Code only:** `agent-ship init` (the default).
- **Copilot in VS Code or on GitHub:** `--tools copilot --ci github`. If you only use Copilot you may also pass `--no-agents-md` to avoid duplicate rules (Copilot reads both files).
- **A mixed team:** `--tools all --ci github`, and review the generated files you do not use before committing.
