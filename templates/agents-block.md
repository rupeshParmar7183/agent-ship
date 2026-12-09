## Agent workflow rules (agent-ship)

These rules apply to every AI coding agent working in this repository, whatever tool it runs in.

- **Never run destructive or irreversible commands:** no force-push, no `DROP`/`TRUNCATE`, no recursive deletes of
  the repo root or home, no interactive schema-push commands. Generate migration files; a human applies them.
- **Do not read or edit secrets:** `.env*` files (except `.env.example`) are off limits.
- **Do not change git history or shared state without being asked:** no pushing, merging or force operations on
  your own initiative. Work on a branch and leave review and merge to the human.
- **Verify, do not assume:** run the project's checks (see `.claude/ship.config.json`, usually typecheck, test,
  lint, build) before saying a change is done, and report failures honestly with the output.
- **Keep changes small and reviewable:** one concern per change, tests next to the code, no unrelated rewrites.
- **Sensitive areas need a human review:** authentication, permissions, payments, database schema or migrations,
  CI/CD, dependencies and infrastructure.

### Working in stages (`/ship` in Claude Code)
Roles: tech lead (triage and plan), developer, senior dev (reviews the FULL lane), tester. Handoff files live in
`work/` (plan, dev notes, review, test report, status). Tools without subagents can follow the same stages by hand:
use the role prompts in `.claude/agents/` as separate sessions, and the helper scripts in `.claude/ship/`.
