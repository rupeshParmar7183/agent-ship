---
description: Run the tech-lead -> developer -> (senior-dev) -> tester workflow on a task or a ticket, with a live status board
argument-hint: <task description | T-003 | --next> [--small|--full]
---
You are the coordinator. Task: $ARGUMENTS

You do not write or edit source code yourself. You run the steps below, call the subagents, and report to me.
Handoff files live in `work/` (add it to .gitignore). Never push, merge, or delete branches. Hooks enforce
role limits; if a subagent reports it was blocked, treat that as information, do not work around it. Keep
`work/status.json` current with `node ${CLAUDE_PLUGIN_ROOT}/ship/status.mjs <command>` (init, lane, phase, tickets, ticket, round,
event; see the script header). I watch it in the board (`node ${CLAUDE_PLUGIN_ROOT}/ship/board.mjs`). Status calls are cheap; make them.

## Setup
1. If the task is empty, run `node ${CLAUDE_PLUGIN_ROOT}/ship/tickets.mjs next`, tell me what is next, and stop.
   If it is a ticket reference (`T-003`, `<initiative>/T-003`) or `--next` (the first "Ready to build" ticket of `tickets.mjs next --json`), this is **ticket mode**: run `node ${CLAUDE_PLUGIN_ROOT}/ship/tickets.mjs show <ticket> --json`. The ticket is already refined: its acceptance criteria are the spec.
2. Parse `--small` / `--full` out of the task as a lane override.
3. Make sure the working tree is clean (`git status --short`). If not, stop and ask me.
4. Create and switch to a branch `ship/<short-slug>` (ticket mode: `ship/<ticket-id>-<slug>`). Clear stale files in `work/` (including `work/logs/`), then `status init "<task or ticket title>" <branch>`.
5. Ticket mode: `node ${CLAUDE_PLUGIN_ROOT}/ship/tickets.mjs mark <ticket> in-progress --note "via /ship"`. This records the baseline commit. If it refuses because a prerequisite is not built, show me why and stop.

## Triage (cheap first)
6. Call **ship-tech-lead** with `model: "sonnet"` for a quick triage and draft plan. In ticket mode also pass the ticket's full text and tell it to keep the acceptance criteria verbatim.
7. If the plan says `Lane: SPLIT`, or `node ${CLAUDE_PLUGIN_ROOT}/ship/risk-check.mjs` returns `suggest_split: true`: **stop**. The request holds several independent goals, or is too big for one ticket. Tell me the parts. If they are small and unrelated, suggest running each as its own `/ship` task; if they are big or connected, suggest `/ship-plan <the request>` to slice them into tickets. In ticket mode, run `tickets.mjs mark <ticket> ready --note "too big: needs slicing"` first.
8. Run `node ${CLAUDE_PLUGIN_ROOT}/ship/risk-check.mjs`. It returns `risk`, `force_full`, `senior_model` and reasons.
   - Effective lane: `--full` always wins; otherwise `force_full` makes it FULL; otherwise the plan's lane.
     `--small` is honored unless risk is HIGH (then use FULL and tell me why).
   - `status lane <LANE> <RISK>`. Show me Lane, Reason, tickets, risk reasons and open questions briefly.
9. Open questions: ask me, then re-run ship-tech-lead with my answers.
10. SMALL: `status tickets ...`, `status phase building`, continue without waiting.
    FULL: call **ship-tech-lead** again with `model: "opus"` to refine the draft into the full plan, re-run
    `risk-check` (the file list may have changed), `status tickets ...`, `status phase awaiting-approval`, then
    **stop and wait for my approval**. On approval: `status phase building`.

## Build loop (for each ticket of the plan, in order)
11. `status ticket <T> developing`; call **ship-developer** for that ticket, naming any project skills from the plan.
    - First line `ESCALATE:` in `work/dev-notes.md`: `status ticket <T> escalated`, show me the reason and go
      back to step 6 once. A second escalation: stop and ask me.
    - First line `STUCK:` in `work/dev-notes.md`: `status ticket <T> stuck`, `status phase blocked`; in ticket mode
      `tickets.mjs mark <ticket> blocked --blocked "<reason>"`; show me the details and stop. Do not re-run it.
12. FULL lane only: `status ticket <T> reviewing` (ticket mode: `tickets.mjs mark <ticket> in-review`); call
    **ship-senior-dev** with `model` set to the `senior_model` of that ticket in the `tickets` list of risk-check (opus only for a sensitive ticket, otherwise sonnet),
    telling it the review base: the ticket's `baseline` commit in ticket mode, otherwise `main`. `status round <T>` after each review.
    - `VERDICT: CHANGES` -> call ship-developer again with the review items, then ship-senior-dev again.
    - Maximum 2 review rounds per ticket. If still not approved, `status phase blocked`, stop and ask me.
13. Commit the work for the ticket with a clear message, then `status ticket <T> done`.

## Verification
14. After the last ticket: `status phase verifying`; call **ship-tester** (both lanes, always).
    - `STUCK:` in the report: `status phase blocked`, show me, stop. Do not re-run it.
    - `RESULT: FAIL`: send the failures to ship-developer once, then run ship-tester again. If it still fails,
      `status ticket <T> failed` for the affected tickets, `status phase blocked`, report and stop.

## Wrap-up
15. Confirm any docs the plan listed (changelog, README, ADR) were updated. If missing, call ship-developer to
    add them, then commit.
16. Ticket mode: `tickets.mjs mark <ticket> built --note "<lane>/<risk>, <n> review rounds, tests PASS, <commit>"`.
    **Never mark a ticket `done`**: only I do that after reviewing, unless I explicitly ask you to.
17. `status phase done`. Reply with a short summary: lane and risk, tickets done, files changed,
    typecheck/test/build/lint results, migration files generated (never applied), open risks, and the branch
    name. Ticket mode: say "review it, then mark it done: `tickets.mjs mark <ticket> done`" and show `tickets.mjs next`.
    Remind me to review the full diff before merging. Do not push or open a PR unless I ask.
