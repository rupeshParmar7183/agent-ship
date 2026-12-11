# Plan big work: initiatives and tickets

`/ship <task>` is for one task. For anything bigger, or several related tasks, slice the work **once** into small tickets that live in your repository. They survive sessions and tools, show what is next, and keep every requirement traceable to the ticket that delivers it.

The ideas (a ticket tree, numbered requirements, a build that stops at "built", a retrospective) are adapted from [BMad Method](https://github.com/bmad-code-org/BMAD-METHOD) (MIT). This is a much smaller, tool-independent version written from scratch; it does not include BMad's personas, document templates or autonomous loop.

## The flow

```
/ship-plan <big request>     slice it into an initiative with numbered requirements and ordered tickets (you approve)
/ship --next                 build the next ready ticket        (or: /ship T-003)
agent-ship tickets next      what is in progress, what waits for you, what is ready, what is blocked
agent-ship tickets mark T-003 done      you review, then mark it done
/ship-retro <initiative>     when everything is done: review the evidence, turn lessons into rules
```

| Step | Who | What happens |
|---|---|---|
| `/ship-plan` | planner (strong model) | writes `work/initiative-plan.md`; a script **validates it** (every requirement covered, dependencies sane, no cycles, criteria present) and lints the wording; nothing is stored until you approve |
| `/ship T-003` | the normal workflow | the ticket's acceptance criteria are the spec. The ticket is marked `in-progress` (recording the **baseline** commit), `in-review`, then `built` |
| you | **you** | review, then `tickets mark T-003 done`. A build never marks a ticket done |
| `/ship-retro` | coordinator | reads the tickets' logs, baselines and diffs; writes `retrospective.md`; proposes config rules you approve one by one |

If a request mixes independent goals or is too big for one ticket, the tech lead answers **`Lane: SPLIT`** and `/ship` stops with a suggestion to run `/ship-plan`, instead of building several things as one tangled change. More than `risk.maxFiles` (default 10) files in one plan does the same.

## Where things live

```
docs/ship/<initiative>/
  initiative.md                  goal, constraints, numbered requirements (REQ-01 ...), done when, out of scope
  tickets/T-001-<slug>.md        one slice: status, after, covers, risk, baseline, acceptance criteria, ## Log
  retrospective.md               written by /ship-retro
```

Change the folder with `"tickets": { "dir": "planning" }` in `.claude/ship.config.json`. Commit these files; they are the plan and the record.

A ticket file starts with front matter you can read and edit:

```yaml
---
id: T-002
title: Show today's bookings on the door display
status: ready          # draft ready in-progress in-review built done blocked dropped
after: [T-001]         # must be in-review, built or done first (a dropped prerequisite blocks)
covers: [REQ-02]       # requirement IDs this ticket delivers
risk: medium
baseline: 3f2a9c1...   # set when work starts; reviews and retrospectives diff from here
---
```

## Rules the tooling enforces

- **Statuses move in order** (`draft → ready → in-progress → in-review → built → done`, plus `blocked`, `dropped`). Skipping review is refused unless you pass `--force`.
- **A ticket cannot start while a prerequisite is unbuilt.**
- **Only a human marks `done`.** Subagents cannot run `tickets.mjs mark`, `add`, `import` or `init`, and cannot edit ticket files; the guard hooks and `agent-ship verify` enforce it.
- **Every requirement needs a ticket** (`trace`), and tickets that cover nothing are flagged.
- **Wording is linted** (advisory): EARS patterns (`WHEN <trigger>, the <system> shall ...`), one `shall` per requirement, no vague words ("fast", "easy", "robust"), no passive voice, no placeholders.

## Commands

```bash
agent-ship tickets next                  # what to do now (add --json for scripts)
agent-ship tickets status [initiative]   # every ticket, its status and what it waits on; non-zero exit on problems
agent-ship tickets show T-003
agent-ship tickets mark T-003 done --note "reviewed"
agent-ship tickets trace                 # requirement -> tickets; non-zero exit if a requirement is uncovered
agent-ship tickets lint [--strict]       # advisory wording check
agent-ship tickets add <initiative> "Title" --after T-001 --covers REQ-02
agent-ship tickets import work/initiative-plan.md [--dry-run]
agent-ship scan                          # suggests config: sensitive paths already covered, very large files worth a triage rule
```

## What is deliberately not included

BMad's persona cast (analyst, PM, UX designer, architect, product owner), its 40 document templates, its unattended multi-ticket loop and its optional modules. The unattended loop is the main omission: running many tickets with no human in between needs a hard budget cap and stop conditions, and is not built yet.

## Verification status

| Part | Status |
|---|---|
| Ticket store, statuses, dependencies, trace, lint, import, scan, guards, `verify` | Automated tests on real temporary git repositories (84 tests, three operating systems in CI). |
| `/ship-plan`, `/ship T-001`, `/ship-retro` in **Claude Code** | **Run live** on a real repository: a feature-sized request was planned, approved and stored; `/ship T-001` built it (baseline recorded, ticket stopped at `built`); the retrospective cited its sources, gave the verdict "not ready" because a ticket was unbuilt, and applied nothing without approval. One run each. |
| `Lane: SPLIT` | Run live twice on the same request (three unrelated tasks). It triggered in one run and not in the other, because the tech lead's judgment varies. The deterministic backstop is the per-ticket rating: `risk-check` rates each ticket on its own, so only a sensitive ticket gets the strong reviewer. That is covered by tests, not yet seen in a live multi-ticket review. |
| The same procedures in Copilot, Cursor, Gemini CLI, Codex | Generated and structurally tested, **not run in those tools** (see [TOOLS.md](TOOLS.md)). |
| Several tickets built one after another without you | Not built. Run `/ship --next` yourself between tickets. |
