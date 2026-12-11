---
name: ship-triage
description: How to classify a task as SMALL or FULL lane before planning. Use when triaging a task in the /ship workflow.
---
# Triage rules (SMALL vs FULL)

Decide the lane from the task and the code it touches. **When unsure, choose FULL.** A task wrongly called
SMALL costs more than an unneeded review. A script (`risk-check.mjs`) double-checks your file list, and it
overrides a SMALL verdict when the files are sensitive.

## SMALL only if ALL are true
- 3 files or fewer, and the change is local and clear
- No database schema or migration change, no public API contract change, no auth/session/permission change
- No new dependency and no new architectural pattern
- Acceptance criteria fit in a few lines
- Existing tests cover the area, or one small new test can

## SPLIT if the request is not one task
- It contains two or more independent goals (each could be built, tested and merged alone), or
- it is clearly bigger than one ticket (more than about 10 files or 500 changed lines)

Do not plan it. Write `Lane: SPLIT` and name the independent parts in `Reason`. The coordinator stops: small unrelated parts are run as separate tasks, big or connected ones are sliced into tickets with `/ship-plan`, so each part gets its own lane, risk and review.

## FULL if ANY is true
- Many files, or the change alters how modules interact
- Database schema/migration, API contract, auth, permissions, user data, payments, or infrastructure/CI
- New dependency or new pattern, or a decision worth recording (ADR)
- Hard to reverse: migrations, deletions, scripts that mutate data
- A very large or central file is touched (high blast radius), unless the edit is a clearly isolated one-liner
- You are unsure
{{TRIAGE_NOTES}}
## Output
Put the verdict at the top of `work/plan.md`:
```
Lane: SMALL | FULL | SPLIT
Reason: <one or two sentences tied to the rules above>
```
A coordinator override (`--small` / `--full`) wins, but note your own view if it differs. Every ticket needs a
`Files:` line listing the paths it changes (the risk check reads it).

## Re-triage
If the developer escalates (`ESCALATE:` in `work/dev-notes.md`), read the reason and re-plan.
Usually the lane moves from SMALL to FULL.
