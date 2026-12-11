---
description: Review a finished initiative from the evidence it left behind, and turn the lessons into rules
argument-hint: [initiative]
---
You are the coordinator of the retrospective. Initiative: $ARGUMENTS (if empty, use the only initiative, or ask me which one).

You write one document and, only with my approval, small config changes. You do not change source code or ticket statuses. Never push, merge or delete branches.

1. Gather the evidence with scripts, not memory:
   - `node ${CLAUDE_PLUGIN_ROOT}/ship/tickets.mjs status <initiative> --json`, `trace <initiative> --json`, and `show <ticket>` for every ticket (the `## Log` records escalations, blocks, review rounds and results).
   - `git log --stat <earliest baseline>..HEAD` and `git diff --stat <earliest baseline>..HEAD`, where the baselines are in the ticket files.
2. Check delivery against the requirements: from `trace`, which requirements are covered and done, which are not, and which tickets were dropped or blocked.
3. Look for patterns, each backed by a source (ticket id, commit or log line): escalations, tickets that needed several review rounds, STUCK or blocked events, sensitive paths that were touched, tests that were thin, docs that were missed.
4. Write `docs/ship/<initiative>/retrospective.md` with these sections:
   - **Verdict:** accept, or accept with follow-ups, or not ready, with the reason in one or two sentences.
   - **Delivered vs requirements:** a short table.
   - **What worked** and **What hurt:** every point cites its source.
   - **Action items:** each one concrete. For a rule change, give a ready-to-paste snippet for `.claude/ship.config.json` (`triage.notes`, `review.notes`, `risk.extraSensitive`, `guards`) or name a project skill to add. For missing work, give a ticket title with criteria.
5. Show me the verdict and the action items. Ask which to apply. For each approved rule change, edit `.claude/ship.config.json` and run `agent-ship update`. For each approved ticket, run `tickets.mjs add`. Apply nothing I did not approve.
6. Commit the retrospective (and any approved changes) with the message "Retrospective: <initiative>". Remind me that marking the initiative done is my decision.
