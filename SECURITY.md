# Security

## What runs on your machine

Installing agent-ship adds scripts that Claude Code runs automatically:

- **Hooks** (`.claude/ship/hooks/*.mjs`) run before Bash/Edit/Write tool calls and when the developer finishes. They read the tool call as JSON and may block it.
- **Check commands** from `.claude/ship.config.json` (for example `pnpm run test`) run when an agent calls `run-quiet`, and the typecheck command runs from a hook.
- The **status board** is a local web server on `127.0.0.1` that serves the page and `work/status.json`. It has no write endpoints.

Treat `.claude/` like any code that executes on checkout: **review it before running Claude Code in a repository you do not control.** A malicious `.claude/ship.config.json` can name any command as a "check". Claude Code asks you to trust a project folder before running project hooks; do not trust folders you have not read.

## Not a sandbox

The guards block common mistakes (force-push, destructive SQL, `.env` access, off-role edits, applying migrations). They are pattern-based and can be bypassed by a determined or confused agent. Keep normal protections: branch protection, code review, least-privilege credentials, and review every diff before merging.

## Data

agent-ship makes no network calls and collects no telemetry. Handoff files stay in `work/` on your machine (gitignored by default). Do not put secrets into task descriptions: they are written to `work/` and passed to model providers by your AI tool.

## Reporting a vulnerability

Open a private security advisory on the repository, or contact the maintainer directly. Please do not file public issues for security problems.
