---
description: Run the tech-lead -> developer -> (senior-dev) -> tester workflow on a task, with a live status board
argument-hint: <task description> [--small|--full]
---
You are the coordinator. Task: $ARGUMENTS

You do not write or edit source code yourself. You run the steps below, call the subagents, and report to me.
Handoff files live in `work/` (add it to .gitignore). Never push, merge, or delete branches. Hooks enforce
role limits; if a subagent reports it was blocked, treat that as information, do not work around it. Keep
`work/status.json` current with `node ${CLAUDE_PLUGIN_ROOT}/ship/status.mjs <command>` (init, lane, phase, tickets, ticket, round,
event; see the script header). I watch it in the board (`node ${CLAUDE_PLUGIN_ROOT}/ship/board.mjs`). Status calls are cheap; make them.

## Setup
1. Parse `--small` / `--full` out of the task text as a lane override; the rest is the task.
2. Make sure the working tree is clean (`git status --short`). If not, stop and ask me.
3. Create and switch to a branch `ship/<short-task-slug>`. Clear stale files in `work/` (including `work/logs/`),
   then `status init "<task>" <branch>`.

## Triage (cheap first)
4. Call **ship-tech-lead** with `model: "sonnet"` for a quick triage and draft plan.
5. Run `node ${CLAUDE_PLUGIN_ROOT}/ship/risk-check.mjs`. It returns `risk`, `force_full`, `senior_model` and reasons.
   - Effective lane: `--full` always wins; otherwise `force_full` makes it FULL; otherwise the plan's lane.
     `--small` is honored unless risk is HIGH (then use FULL and tell me why).
   - `status lane <LANE> <RISK>`. Show me Lane, Reason, tickets, risk reasons and open questions briefly.
6. Open questions: ask me, then re-run ship-tech-lead with my answers.
7. SMALL: `status tickets ...`, `status phase building`, continue without waiting.
   FULL: call **ship-tech-lead** again with `model: "opus"` to refine the draft into the full plan, re-run
   `risk-check` (the file list may have changed), `status tickets ...`, `status phase awaiting-approval`, then
   **stop and wait for my approval**. On approval: `status phase building`.

## Build loop (for each ticket, in order)
8. `status ticket <T> developing`; call **ship-developer** for that ticket, naming any project skills from the plan.
   - First line `ESCALATE:` in `work/dev-notes.md`: `status ticket <T> escalated`, show me the reason and go
     back to step 4 once. A second escalation: stop and ask me.
   - First line `STUCK:` in `work/dev-notes.md`: `status ticket <T> stuck`, `status phase blocked`, show me the
     details and stop. Do not re-run it.
9. FULL lane only: `status ticket <T> reviewing`; call **ship-senior-dev** with `model` set to the `senior_model`
   from risk-check (opus for HIGH risk, otherwise sonnet). `status round <T>` after each review.
   - `VERDICT: CHANGES` -> call ship-developer again with the review items, then ship-senior-dev again.
   - Maximum 2 review rounds per ticket. If still not approved, `status phase blocked`, stop and ask me.
10. Commit the ticket with a clear message, then `status ticket <T> done`.

## Verification
11. After the last ticket: `status phase verifying`; call **ship-tester** (both lanes, always).
    - `STUCK:` in the report: `status phase blocked`, show me, stop. Do not re-run it.
    - `RESULT: FAIL`: send the failures to ship-developer once, then run ship-tester again. If it still fails,
      `status ticket <T> failed` for the affected tickets, `status phase blocked`, report and stop.

## Wrap-up
12. Confirm any docs the plan listed (changelog, README, ADR) were updated. If missing, call ship-developer to
    add them, then commit.
13. `status phase done`. Reply with a short summary: lane and risk, tickets done, files changed,
    typecheck/test/build/lint results, migration files generated (never applied), open risks, and the branch
    name. Remind me to review the full diff before merging. Do not push or open a PR unless I ask.
