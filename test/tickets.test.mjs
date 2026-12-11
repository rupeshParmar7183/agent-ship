import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RUNTIME, gitInit, makeProject, runNode } from './helpers.mjs';

const imp = (f) => import(pathToFileURL(path.join(RUNTIME, 'lib', f)).href);
const { parse, stringify } = await imp('frontmatter.mjs');
const { lintRequirement, lintCriterion } = await imp('speclint.mjs');
const TICKETS = path.join(RUNTIME, 'tickets.mjs');

const SLICE = `Initiative: check-in
Title: Door check-in
Goal: People check in at the room door so unused bookings are released.
Constraints:
- Guests never see attendance data.
Requirements:
- REQ-01: WHEN a visitor taps check-in, the kiosk service shall record attendance for the active booking.
- REQ-02: WHILE a tablet stays paired, the kiosk display shall list today's bookings.
Done when:
- A visitor can check in from the door tablet.
Out of scope:
- Payments.
Open questions:
- none
Tickets:
  1. Record attendance when a visitor taps check-in
     Covers: REQ-01
     After: none
     Risk: medium
     Criteria:
       - Tapping check-in on a booked room stores one attendance record.
       - Tapping twice stores only one record.
  2. Show today's bookings on the door display
     Covers: REQ-02
     After: #1
     Criteria:
       1. The display lists every booking for today in time order.
       2. The list refreshes within 5 seconds of a new booking.
`;

function project(extra = {}) {
  const root = makeProject({ 'package.json': { name: 't' }, 'slice.txt': SLICE, '.gitignore': 'work/\n', ...extra });
  gitInit(root, true);
  return root;
}
const t = (root, ...a) => runNode(TICKETS, a, root);
const j = (root, ...a) => JSON.parse(t(root, ...a, '--json').stdout);
const importIt = (root) => assert.equal(t(root, 'import', 'slice.txt').code, 0);
const file = (root, id) => path.join(root, 'docs/ship/check-in/tickets', readdirSync(path.join(root, 'docs/ship/check-in/tickets')).find((f) => f.startsWith(id)));

test('front matter round-trips lists, quotes and the body', () => {
  const text = stringify({ id: 'T-001', title: 'Fix: the "thing", ok', after: ['T-000'], covers: ['REQ-01', 'a, b'], n: 3, done: false }, '\n## Body\ntext\n');
  const { data, body } = parse(text);
  assert.deepEqual(data, { id: 'T-001', title: 'Fix: the "thing", ok', after: ['T-000'], covers: ['REQ-01', 'a, b'], n: 3, done: false });
  assert.equal(body, '## Body\ntext\n');
  assert.deepEqual(parse('no front matter').data, {});
});

test('spec lint: EARS, weak and vague wording, compound and long statements', () => {
  const rules = (txt) => lintRequirement('REQ-1', txt).map((f) => f.rule);
  assert.deepEqual(rules('WHEN a visitor taps check-in, the kiosk shall record attendance.'), []);
  assert.deepEqual(rules('The service shall reject expired tokens.'), []);
  assert.ok(rules('The system should be fast.').includes('no-shall'));
  assert.ok(rules('The system should be fast.').includes('vague'));
  assert.ok(rules('WHEN a visitor taps check-in the kiosk shall record attendance.').includes('ears-comma'));
  assert.ok(rules('IF the token is invalid, the service shall reject it.').includes('ears-then'));
  assert.ok(rules('The email shall be sent to the user.').includes('passive'));
  assert.ok(rules('The system shall save the file and the system shall log it.').includes('compound'));
  assert.ok(rules(`The system shall ${'do something very specific '.repeat(10)}.`).includes('long'));
  assert.ok(lintCriterion('x', 'It works well and is intuitive').some((f) => f.rule === 'vague'));
  // names are not vague words: enum values and code spans
  assert.deepEqual(rules('WHEN a question has difficulty EASY, the app shall show the Easy badge.').filter((r) => r === 'vague'), ['vague'], 'prose "Easy" is still flagged');
  assert.deepEqual(rules('WHEN a question has difficulty EASY, the app shall show the EASY badge.'), []);
  assert.deepEqual(rules('WHEN the user taps `quick`, the app shall open the QUICK panel.'), []);
  assert.ok(rules('The app shall load TBD pages.').includes('vague'), 'TBD is still flagged');
  assert.deepEqual(lintCriterion('x', 'Rendering with counts { EASY: 4 } shows the label EASY with 4.'), []);
  assert.ok(lintCriterion('x', 'works').some((f) => f.rule === 'short'));
});

test('import: a dry run writes nothing, a real import writes the initiative and linked tickets', () => {
  const root = project();
  const dry = JSON.parse(t(root, 'import', 'slice.txt', '--dry-run', '--json').stdout);
  assert.equal(dry.ok, true);
  assert.equal(dry.tickets.length, 2);
  assert.ok(!existsSync(path.join(root, 'docs/ship')));
  importIt(root);
  assert.ok(existsSync(path.join(root, 'docs/ship/check-in/initiative.md')));
  const s = j(root, 'status', 'check-in');
  assert.deepEqual(s[0].tickets.map((x) => [x.id, x.status, x.after, x.covers]), [['T-001', 'ready', [], ['REQ-01']], ['T-002', 'ready', ['T-001'], ['REQ-02']]]);
  assert.match(readFileSync(file(root, 'T-002'), 'utf8'), /1\. The display lists every booking/);
});

test('import rejects a bad slice with specific errors and writes nothing', () => {
  const cases = [
    [SLICE.replace('Covers: REQ-02', 'Covers: REQ-09'), /Covers REQ-09, which is not a requirement/],
    [SLICE.replace('Covers: REQ-02', 'Covers: REQ-01'), /requirement REQ-02 is not covered/],
    [SLICE.replace('After: #1', 'After: #2'), /After #2 must be an EARLIER ticket/],
    [SLICE.replace('After: #1', 'After: #7'), /After "#7" must be like #1/],
    [SLICE.replace('Risk: medium', 'Risk: scary'), /Risk must be low, medium or high/],
    [SLICE.replace(/Criteria:\n\s+- Tapping check-in[\s\S]*?only one record\.\n/, 'Criteria:\n'), /no Criteria/],
    [SLICE.replace('Initiative: check-in', 'Initiative: Check In'), /must be lowercase letters, digits and hyphens/],
    [SLICE.replace(/Requirements:[\s\S]*?Done when:/, 'Done when:'), /missing section "Requirements:"/],
  ];
  for (const [text, re] of cases) {
    const root = project({ 'slice.txt': text });
    const r = JSON.parse(t(root, 'import', 'slice.txt', '--json').stdout);
    assert.equal(r.ok, false, String(re));
    assert.ok(r.errors.some((e) => re.test(e)), `${re}: ${JSON.stringify(r.errors)}`);
    assert.ok(!existsSync(path.join(root, 'docs/ship')), 'nothing written on error');
  }
  const root = project();
  importIt(root);
  const again = JSON.parse(t(root, 'import', 'slice.txt', '--json').stdout);
  assert.ok(again.errors.some((e) => /already exists/.test(e)));
});

test('next: ready, blocked by prerequisites, built waits for a human, and everything-done message', () => {
  const root = project();
  importIt(root);
  let n = j(root, 'next');
  assert.deepEqual(n.ready.map((x) => x.id), ['T-001']);
  assert.match(n.blocked[0].why, /T-001 is ready/);
  t(root, 'mark', 'T-001', 'in-progress');
  t(root, 'mark', 'T-001', 'in-review');
  n = j(root, 'next');
  assert.deepEqual(n.in_progress.map((x) => x.id), ['T-001']);
  assert.deepEqual(n.ready.map((x) => x.id), ['T-002'], 'in-review already satisfies the prerequisite');
  t(root, 'mark', 'T-001', 'built');
  assert.deepEqual(j(root, 'next').awaiting_human.map((x) => x.id), ['T-001']);
  t(root, 'mark', 'T-001', 'done');
  t(root, 'mark', 'T-002', 'in-progress');
  t(root, 'mark', 'T-002', 'built');
  t(root, 'mark', 'T-002', 'done');
  const text = t(root, 'next').stdout;
  assert.match(text, /2\/2 done/);
  assert.match(text, /Run the retrospective: \/ship-retro check-in/);
});

test('mark: legal moves only, prerequisites enforced, baseline and log recorded, done is closed', () => {
  const root = project();
  importIt(root);
  const refuse = t(root, 'mark', 'T-002', 'in-progress');
  assert.equal(refuse.code, 2);
  assert.match(refuse.stderr, /T-002 cannot start yet: T-001 is ready/);
  assert.equal(t(root, 'mark', 'T-002', 'in-progress', '--force').code, 0);
  t(root, 'mark', 'T-002', 'ready');
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim();
  const started = j(root, 'mark', 'T-001', 'in-progress', '--note', 'via /ship');
  assert.equal(started.baseline, head, 'the baseline is the commit before the work starts');
  assert.equal(t(root, 'mark', 'T-001', 'done').code, 2, 'cannot skip review: in-progress -> done');
  assert.match(t(root, 'mark', 'T-001', 'blocked').stderr, /needs --blocked/);
  t(root, 'mark', 'T-001', 'blocked', '--blocked', 'waiting for design');
  assert.match(j(root, 'next').blocked[0].why, /waiting for design/);
  t(root, 'mark', 'T-001', 'in-progress');
  t(root, 'mark', 'T-001', 'built');
  t(root, 'mark', 'T-001', 'done');
  assert.match(t(root, 'mark', 'T-001', 'ready').stderr, /it is closed/);
  assert.equal(t(root, 'mark', 'T-001', 'ready', '--force').code, 0);
  const text = readFileSync(file(root, 'T-001'), 'utf8');
  assert.match(text, /baseline: [0-9a-f]{40}/);
  assert.match(text, /in-progress: via \/ship/);
  assert.match(text, /built\n/);
  assert.equal((text.match(/baseline:/g) || []).length, 1, 'the baseline is set once');
  assert.ok(!/blocked_reason/.test(text), 'the block reason is cleared when unblocked');
});

test('trace and status report uncovered requirements, unknown covers, cycles, order conflicts, bad ids', () => {
  const root = project();
  importIt(root);
  assert.equal(t(root, 'trace').code, 0);
  assert.deepEqual(j(root, 'trace').uncovered, []);
  const dir = path.join(root, 'docs/ship/check-in');
  writeFileSync(path.join(dir, 'initiative.md'), readFileSync(path.join(dir, 'initiative.md'), 'utf8').replace('## Done when', '- REQ-03: The system shall export reports.\n\n## Done when'));
  const tr = t(root, 'trace', '--json');
  assert.equal(tr.code, 1);
  assert.deepEqual(JSON.parse(tr.stdout).uncovered, ['REQ-03']);
  // hand-edited problems
  const f2 = file(root, 'T-002');
  writeFileSync(f2, readFileSync(f2, 'utf8').replace('after: [T-001]', 'after: [T-009, T-002]').replace('covers: [REQ-02]', 'covers: [REQ-02, REQ-42]'));
  const kinds = j(root, 'status')[0].problems.map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['self-dependency', 'unknown-after', 'unknown-covers']);
  const f1 = file(root, 'T-001');
  writeFileSync(f1, readFileSync(f1, 'utf8').replace('after: []', 'after: [T-002]'));
  writeFileSync(f2, readFileSync(f2, 'utf8').replace('after: [T-009, T-002]', 'after: [T-001]'));
  const cycle = j(root, 'status')[0].problems.map((p) => p.kind);
  assert.ok(cycle.includes('cycle') && cycle.includes('order-conflict'), cycle.join());
});

test('lint reports weak requirements and tickets without criteria; --strict fails on findings', () => {
  const root = project({ 'slice.txt': SLICE.replace('shall list today\'s bookings', 'should quickly list today\'s bookings') });
  importIt(root);
  const lint = j(root, 'lint').findings;
  assert.ok(lint.some((f) => f.id === 'REQ-02' && f.rule === 'no-shall'));
  assert.equal(t(root, 'lint').code, 0, 'advisory by default');
  assert.equal(t(root, 'lint', '--strict').code, 1);
  t(root, 'add', 'check-in', 'Loose ticket', '--covers', 'REQ-01');
  assert.ok(j(root, 'lint').findings.some((f) => f.rule === 'placeholder'), 'a ticket added by hand still has the unfilled criterion');
});

test('add, init, show and ambiguous references', () => {
  const root = project();
  importIt(root);
  const add = j(root, 'add', 'check-in', 'Export attendance report', '--after', 'T-002', '--covers', 'REQ-01', '--hitl', 'Finance reviews the format');
  assert.equal(add.id, 'T-003');
  assert.equal(j(root, 'show', 'T-003').hitl, 'Finance reviews the format');
  assert.equal(t(root, 'init', 'billing', 'Billing').code, 0);
  assert.equal(t(root, 'init', 'Billing').code, 2);
  t(root, 'add', 'billing', 'Charge a card');
  assert.match(t(root, 'show', 'T-001').stderr, /exists in several initiatives/);
  assert.equal(j(root, 'show', 'check-in/T-001').id, 'T-001');
  assert.match(t(root, 'show', 'banana').stderr, /not a ticket reference/);
});

test('the configured tickets directory is used', () => {
  const root = project({ '.claude/ship.config.json': { tickets: { dir: 'planning' } } });
  importIt(root);
  assert.ok(existsSync(path.join(root, 'planning/check-in/initiative.md')));
  assert.ok(!existsSync(path.join(root, 'docs/ship')));
});

test('with no initiatives the next command explains how to start', () => {
  const root = project();
  const r = t(root, 'next');
  assert.equal(r.code, 2);
  assert.match(r.stderr, /no initiatives yet/);
});
