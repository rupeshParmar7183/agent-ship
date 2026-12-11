# Configuration

Resolution order, later wins: built-in defaults, auto-detected project facts (package manager, workspaces, scripts), then `.claude/ship.config.json`, then your personal `.claude/ship.config.local.json` (gitignored; objects merge key by key, lists are replaced). `agent-ship config` prints the result.

## Top-level keys

| Key | Type | Meaning |
|---|---|---|
| `project` | string | Name used in the agent prompts. Default: `package.json` name or folder name. |
| `instructionFiles` | string[] | Files the agents read first. Default `["AGENTS.md", "CLAUDE.md"]`. |
| `changelog` | string or null | If set, the developer adds a dated row there (reading only its first 20 lines). |
| `workspaces` | `{name, path, pkg}[]` | Monorepo packages. Auto-detected from `pnpm-workspace.yaml` or `package.json` `workspaces`. |
| `checks` | object | Named checks the agents may run. See below. |
| `risk` | object | Triage risk rules. See below. |
| `guards` | object | Extra blocked commands. See below. |
| `tests.patterns` | regex[] | Paths the tester may edit. Defaults cover `*.spec.*`, `*.test.*`, `test/`, `tests/`, `__tests__/`, `*_test.go`, `test_*.py`, `*_spec.rb`, ... |
| `protectedFiles` | string[] | Files no subagent may edit (lockfiles by default). |
| `tools` | string[] | Which AI tools get entry points: `claude` (default), `copilot`, `cursor`, `gemini`, `codex`, `generic`. Set with `init --tools ...`; see [TOOLS.md](TOOLS.md). |
| `tickets.dir` | string | Where initiatives and tickets live. Default `docs/ship`. See [TICKETS.md](TICKETS.md). |
| `risk.maxFiles` | number | More files than this in one plan suggests slicing it into tickets (`suggest_split`). Default 10. |
| `ci` | string or null | `"github"` adds a pull-request check that runs `verify` (set with `init --ci github`). |
| `triage.notes` | string[] | Project-specific triage rules, rendered into the `ship-triage` skill (for example "touching `billing.service.ts` is always FULL"). |
| `review.notes` | string[] | Extra checks for the reviewer, rendered as bullets in its checklist (for example a product rule that every change must respect). |

Re-run `agent-ship update` after changing `project`, `instructionFiles`, `changelog`, `triage.notes` or `review.notes`, because they are rendered into the agent prompts and skills. (Plugin installs cannot render project notes; put such rules in `CLAUDE.md` or `AGENTS.md` instead.)

## `checks`

A check is a named command that agents run through `run-quiet`; they choose the name, never the command. The usual names are `typecheck`, `test`, `lint` and `build`.

```json
"checks": {
  "test":      { "_": "pnpm run test", "api": "pnpm --filter api run test", "web": "pnpm --filter web run test" },
  "typecheck": "npm run typecheck",
  "build":     false
}
```

- A string applies everywhere. An object maps a workspace name to a command; `"_"` is the repo root.
- `false` disables a check. The developer hook skips typechecking when there is no `typecheck` check.
- Commands are split on whitespace and run without a shell (on Windows, through the `.cmd` shim). Use `npm run`, `make` or a script for anything that needs quoting or pipes.
- Lint scripts that contain `--fix` are never auto-selected.
- Agents may pass extra arguments after `--` (for example a test file path), limited to letters, digits and `@ : . / = \ -`.

## `risk`

```json
"risk": {
  "maxSmallFiles": 3,
  "sensitive": [ { "pattern": "regex", "reason": "text" } ],
  "extraSensitive": [ { "pattern": "(^|/)ledger/", "reason": "financial ledger" } ]
}
```

`sensitive` replaces the defaults (auth, permissions, migrations and schemas, CI/CD, dependency manifests and lockfiles, infrastructure, secrets, payments). `extraSensitive` adds to them. Patterns are case-insensitive regexes matched against the forward-slash paths in the plan's `Files:` lines.

`risk-check` returns `HIGH` when any file matches a rule, `MEDIUM` for the FULL lane, too many files, or no `Files:` line, otherwise `LOW`. A SMALL plan with `HIGH` or `MEDIUM` risk reasons is forced to FULL.

## `guards`

```json
"guards": {
  "blockedForAll": [ ... ],            "extraBlockedForAll": [ { "pattern": "terraform\\s+apply", "reason": "..." } ],
  "blockedForSubagents": [ ... ],      "extraBlockedForSubagents": [ ]
}
```

Patterns are matched against the whole Bash command. `blockedForAll` also applies to the coordinator; `blockedForSubagents` applies only to the four role agents. The defaults block schema pushes and database resets for everyone, and migrations and seeds for subagents (they may generate migration files but not apply them).

Always-on rules (not configurable): force-push, `DROP`/`TRUNCATE`, `rm -rf` of roots, state-changing git for subagents, `.env` access, off-role file edits, and the reviewer's read-only allowlist.
