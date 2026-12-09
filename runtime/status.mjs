#!/usr/bin/env node
// Tiny status tracker for /ship. The coordinator calls this at each step; the board viewer
// (.claude/tools/board.mjs) shows work/status.json live. No dependencies.
//   status.mjs init "<task>" <branch>
//   status.mjs lane SMALL|FULL [LOW|MEDIUM|HIGH]
//   status.mjs phase triage|awaiting-approval|building|verifying|done|blocked
//   status.mjs tickets "T1:Title one" "T2:Title two"        (replaces the ticket list)
//   status.mjs ticket T1 todo|developing|reviewing|testing|done|failed|escalated|stuck
//   status.mjs round T1                                       (adds one review round)
//   status.mjs event "<message>"
//   status.mjs show                                           (prints a text board)
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
const file = path.join(root, 'work', 'status.json');
const PHASES = ['triage', 'awaiting-approval', 'building', 'verifying', 'done', 'blocked'];
const STATES = ['todo', 'developing', 'reviewing', 'testing', 'done', 'failed', 'escalated', 'stuck'];
const [cmd, ...a] = process.argv.slice(2);
const now = () => new Date().toISOString();
const die = (m) => {
  console.error(m);
  process.exit(1);
};

const load = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);
const save = (s) => {
  s.updatedAt = now();
  s.events = (s.events || []).slice(-30); // keep the file small
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(s, null, 2));
  renameSync(`${file}.tmp`, file); // atomic, so the viewer never reads a half-written file
};
const log = (s, msg) => (s.events = [...(s.events || []), { t: now(), msg }]);

if (cmd === 'init') {
  const s = { task: a[0] || '(untitled)', branch: a[1] || '', lane: 'PENDING', risk: '', phase: 'triage', startedAt: now(), tickets: [], events: [] };
  log(s, 'Task started');
  save(s);
} else if (cmd === 'show') {
  const s = load();
  if (!s) die('no status yet');
  console.log(`${s.task}  [${s.lane}${s.risk ? '/' + s.risk : ''}]  phase=${s.phase}  branch=${s.branch}`);
  for (const t of s.tickets) console.log(`  ${t.id.padEnd(4)} ${t.state.padEnd(10)} R${t.reviewRounds}  ${t.title}`);
  for (const e of s.events.slice(-5)) console.log(`  ${e.t.slice(11, 19)} ${e.msg}`);
} else {
  const s = load();
  if (!s) die('run "status.mjs init" first');
  if (cmd === 'lane') {
    if (!['SMALL', 'FULL'].includes(a[0])) die('lane must be SMALL or FULL');
    s.lane = a[0];
    if (a[1]) s.risk = a[1].toUpperCase();
    log(s, `Lane: ${s.lane}${s.risk ? ` (risk ${s.risk})` : ''}`);
  } else if (cmd === 'phase') {
    if (!PHASES.includes(a[0])) die(`phase must be one of ${PHASES.join(', ')}`);
    s.phase = a[0];
    log(s, `Phase: ${a[0]}`);
  } else if (cmd === 'tickets') {
    s.tickets = a.map((x) => {
      const i = x.indexOf(':');
      return { id: i > 0 ? x.slice(0, i).trim() : x.trim(), title: i > 0 ? x.slice(i + 1).trim() : '', state: 'todo', reviewRounds: 0 };
    });
    log(s, `${s.tickets.length} ticket(s) planned`);
  } else if (cmd === 'ticket') {
    const t = s.tickets.find((x) => x.id === a[0]);
    if (!t) die(`unknown ticket ${a[0]}`);
    if (!STATES.includes(a[1])) die(`state must be one of ${STATES.join(', ')}`);
    t.state = a[1];
    log(s, `${t.id}: ${a[1]}`);
  } else if (cmd === 'round') {
    const t = s.tickets.find((x) => x.id === a[0]);
    if (!t) die(`unknown ticket ${a[0]}`);
    t.reviewRounds += 1;
    log(s, `${t.id}: review round ${t.reviewRounds}`);
  } else if (cmd === 'event') {
    log(s, a.join(' '));
  } else {
    die('commands: init lane phase tickets ticket round event show');
  }
  save(s);
}
