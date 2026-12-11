import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { RUNTIME, gitInit, makeProject, runNode, runHook } from './helpers.mjs';

const RISK = path.join(RUNTIME, 'risk-check.mjs');
const QUIET = path.join(RUNTIME, 'run-quiet.mjs');
const STATUS = path.join(RUNTIME, 'status.mjs');
const VERIFY = path.join(RUNTIME, 'hooks', 'verify-developer.mjs');

const risk = (plan) => {
  const root = makeProject({ 'package.json': {}, 'work/plan.md': plan });
  return JSON.parse(runNode(RISK, [], root).stdout);
};

test('risk-check: a harmless SMALL change stays LOW', () => {
  const r = risk('Lane: SMALL\nTickets:\n  T1: x\n    Files: src/components/Button.tsx\n');
  assert.equal(r.risk, 'LOW');
  assert.equal(r.force_full, false);
  assert.equal(r.senior_model, 'sonnet');
});

test('risk-check: sensitive paths force FULL and HIGH risk', () => {
  for (const f of ['src/auth/login.service.ts', 'prisma/schema.prisma', 'db/migrations/001.sql', '.github/workflows/ci.yml', 'package.json', 'src/billing/charge.ts', 'Dockerfile', '.env.production']) {
    const r = risk(`Lane: SMALL\n  T1: x\n    Files: ${f}\n`);
    assert.equal(r.risk, 'HIGH', f);
    assert.equal(r.force_full, true, f);
    assert.equal(r.senior_model, 'opus', f);
  }
});

test('risk-check: too many files, or no Files line, cannot stay SMALL', () => {
  const many = risk('Lane: SMALL\n  T1: x\n    Files: a/1.ts, a/2.ts, a/3.ts, a/4.ts\n');
  assert.equal(many.force_full, true);
  assert.equal(many.risk, 'MEDIUM');
  const none = risk('Lane: SMALL\nReason: tiny\n');
  assert.equal(none.force_full, true);
  assert.ok(none.reasons.some((x) => /no "Files:" line/.test(x)));
});

test('risk-check: docs do not count toward the file limit; FULL lane is MEDIUM at least', () => {
  const docs = risk('Lane: SMALL\n  T1: x\n    Files: src/a.ts, docs/a.md, docs/b.md, docs/c.md, README.md\n');
  assert.equal(docs.force_full, false);
  assert.equal(risk('Lane: FULL\n  T1: x\n    Files: src/a.ts\n').risk, 'MEDIUM');
});

test('run-quiet: runs a configured check, keeps the exit code, saves the full log', () => {
  const root = makeProject({
    'package.json': { name: 'q' },
    'noisy.mjs': 'for (let i = 1; i <= 200; i++) console.log("line " + i); console.error("boom"); process.exit(3);',
    '.claude/ship.config.json': { checks: { test: 'node noisy.mjs' } },
  });
  const r = runNode(QUIET, ['test'], root);
  assert.equal(r.code, 3);
  assert.match(r.stdout, /exit=3/);
  assert.match(r.stdout, /earlier lines omitted/);
  assert.match(r.stdout, /boom/);
  const logs = readdirSync(path.join(root, 'work', 'logs'));
  assert.equal(logs.length, 1);
});

test('run-quiet: keeps stdout/stderr in real order, strips colors, ends with the summary', () => {
  const root = makeProject({
    'package.json': { name: 'o' },
    'mixed.mjs': 'process.stdout.write("first\\n"); process.stderr.write("\\u001b[31mmiddle (stderr, red)\\u001b[0m\\n"); process.stdout.write("Tests: 3 passed\\n");',
    '.claude/ship.config.json': { checks: { test: 'node mixed.mjs' } },
  });
  const out = runNode(QUIET, ['test'], root).stdout;
  const body = out.slice(out.indexOf('first'));
  assert.equal(body.trim(), 'first\nmiddle (stderr, red)\nTests: 3 passed');
  assert.doesNotMatch(out, /\u001b/);
});

test('run-quiet: refuses unknown checks and unsafe extra arguments', () => {
  const root = makeProject({ 'package.json': {}, '.claude/ship.config.json': { checks: { test: 'node -v' } } });
  assert.equal(runNode(QUIET, ['deploy'], root).code, 2);
  assert.equal(runNode(QUIET, ['test', '--', 'a;rm -rf /'], root).code, 2);
  assert.equal(runNode(QUIET, ['test', '--', '$(whoami)'], root).code, 2);
  assert.equal(runNode(QUIET, [], root).code, 2);
  assert.equal(runNode(QUIET, ['test'], root).code, 0);
});

test('status: tracks lane, tickets and events; rejects bad input', () => {
  const root = makeProject({});
  const s = (...a) => runNode(STATUS, a, root);
  assert.equal(s('init', 'Add login', 'ship/login').code, 0);
  assert.equal(s('lane', 'FULL', 'HIGH').code, 0);
  assert.equal(s('tickets', 'T1:Token table', 'T2:Endpoint').code, 0);
  assert.equal(s('ticket', 'T1', 'done').code, 0);
  assert.equal(s('round', 'T2').code, 0);
  assert.notEqual(s('ticket', 'T9', 'done').code, 0);
  assert.notEqual(s('phase', 'nonsense').code, 0);
  const shown = s('show').stdout;
  assert.match(shown, /FULL\/HIGH/);
  assert.match(shown, /T1\s+done/);
  assert.ok(existsSync(path.join(root, 'work', 'status.json')));
});

const uid = (p) => `${p}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

test('verify-developer: sends the developer back twice, then lets it finish', () => {
  const root = makeProject({
    'package.json': { name: 'v' },
    'tc.mjs': 'console.error("error TS2322: bad type"); process.exit(1);',
    '.claude/ship.config.json': { checks: { typecheck: 'node tc.mjs' } },
  });
  mkdirSync(path.join(root, 'node_modules'));
  gitInit(root, true);
  writeFileSync(path.join(root, 'a.ts'), 'export const a = 1;'); // a real code change
  const input = { agent_type: 'ship-developer', agent_id: uid('retry'), cwd: root };
  const first = JSON.parse(runHook(VERIFY, input, root).stdout);
  assert.equal(first.decision, 'block');
  assert.match(first.reason, /attempt 1 of 2/);
  assert.match(JSON.parse(runHook(VERIFY, input, root).stdout).reason, /attempt 2 of 2/);
  assert.equal(runHook(VERIFY, input, root).stdout, '', 'third time it gives up and lets the tester report');
});

test('verify-developer: passes silently when typecheck succeeds', () => {
  const root = makeProject({ 'package.json': {}, 'ok.mjs': 'process.exit(0)', '.claude/ship.config.json': { checks: { typecheck: 'node ok.mjs' } } });
  mkdirSync(path.join(root, 'node_modules'));
  gitInit(root, true);
  writeFileSync(path.join(root, 'a.ts'), 'x');
  assert.equal(runHook(VERIFY, { agent_id: uid('pass') }, root).stdout, '');
});

test('verify-developer: ignores docs-only, work/ and .claude/ changes (a failing check must not run)', () => {
  const root = makeProject({ 'package.json': {}, 'README.md': 'a', '.claude/ship.config.json': { checks: { typecheck: 'node does-not-exist.mjs' } } });
  mkdirSync(path.join(root, 'node_modules'));
  gitInit(root, true);
  writeFileSync(path.join(root, 'README.md'), 'changed');
  mkdirSync(path.join(root, 'work'), { recursive: true });
  writeFileSync(path.join(root, 'work/plan.md'), 'x');
  writeFileSync(path.join(root, '.claude/notes.txt'), 'x');
  assert.equal(runHook(VERIFY, { agent_id: uid('docs') }, root).stdout, '');
});

test('verify-developer: no typecheck configured, or dependencies not installed, means skip', () => {
  const none = makeProject({ 'package.json': {} });
  gitInit(none, true);
  writeFileSync(path.join(none, 'a.ts'), 'x');
  assert.equal(runHook(VERIFY, { agent_id: uid('none') }, none).stdout, '');
  const nodeps = makeProject({ 'package.json': {}, '.claude/ship.config.json': { checks: { typecheck: 'node nope.mjs' } } });
  gitInit(nodeps, true);
  writeFileSync(path.join(nodeps, 'a.ts'), 'x');
  assert.equal(runHook(VERIFY, { agent_id: uid('nodeps') }, nodeps).stdout, '');
});

test('risk-check: SPLIT stops the run, and an oversized ticket suggests splitting', () => {
  const split = risk('Lane: SPLIT\nReason: two independent goals: a comment and an auth change\n');
  assert.equal(split.plan_lane, 'SPLIT');
  assert.equal(split.suggest_split, true);
  const files = Array.from({ length: 11 }, (_, i) => `src/f${i}.ts`).join(', ');
  const big = risk(`Lane: FULL\n  T1: x\n    Files: ${files}\n`);
  assert.equal(big.suggest_split, true);
  assert.ok(big.reasons.some((r) => /consider \/ship-plan/.test(r)));
  assert.equal(risk('Lane: SMALL\n  T1: x\n    Files: src/a.ts\n').suggest_split, false);
});

test('scan: languages, frameworks, sensitive coverage, very large files, suggested config', () => {
  const big = Array.from({ length: 700 }, (_, i) => `export const v${i} = ${i};`).join('\n');
  const root = makeProject({
    'package.json': { name: 's', dependencies: { next: '1', 'drizzle-orm': '1' }, scripts: { test: 'jest' } },
    'src/auth/session.ts': 'x\n',
    'src/db/migrations/001.sql': 'x\n',
    'src/huge.ts': big,
    'CHANGELOG.md': 'c\n',
    'AGENTS.md': 'a\n',
  });
  gitInit(root, true);
  const r = JSON.parse(runNode(path.join(RUNTIME, 'scan.mjs'), ['--json'], root).stdout);
  assert.ok(r.languages.TypeScript >= 2);
  assert.deepEqual(r.frameworks, ['next', 'drizzle-orm']);
  assert.ok(r.sensitiveAlreadyCovered['auth/session'] && r.sensitiveAlreadyCovered['database schema or migrations']);
  assert.equal(r.largeFiles[0].file, 'src/huge.ts');
  assert.equal(r.suggestedConfig.changelog, 'CHANGELOG.md');
  assert.match(r.suggestedConfig.triage.notes[0], /src\/huge\.ts.*FULL/);
  assert.equal(runNode(path.join(RUNTIME, 'scan.mjs'), [], makeProject({ 'package.json': {} })).code, 2, 'not a git repository');
});

test('local config overrides the shared one: objects merge key by key, lists are replaced', async () => {
  const { loadConfig } = await import(pathToFileURL(path.join(RUNTIME, 'lib', 'config.mjs')).href);
  const root = makeProject({
    'package.json': { name: 'c' },
    '.claude/ship.config.json': { changelog: 'CHANGELOG.md', risk: { maxSmallFiles: 3 }, triage: { notes: ['shared'] }, checks: { test: 'make test' } },
    '.claude/ship.config.local.json': { risk: { maxSmallFiles: 5 }, triage: { notes: ['mine'] }, checks: { lint: 'make lint' } },
  });
  const cfg = loadConfig(root);
  assert.equal(cfg.changelog, 'CHANGELOG.md');
  assert.equal(cfg.risk.maxSmallFiles, 5);
  assert.ok(cfg.risk.sensitive.length > 0, 'defaults survive');
  assert.deepEqual(cfg.triage.notes, ['mine']);
  assert.equal(cfg.checks.test, 'make test');
  assert.equal(cfg.checks.lint, 'make lint');
});

test('risk-check rates each ticket on its own, so only the sensitive one needs the strong reviewer', () => {
  const r = risk(`Lane: FULL
Tickets:
  T1: comment on a label
    Files: apps/web/src/lib/difficulty.ts
  T2: comment on the auth service
    Files: apps/api/src/auth/auth.service.ts
  T3: add a test
    Files: apps/web/src/lib/utils.test.ts, docs/notes.md
`);
  assert.equal(r.risk, 'HIGH', 'the run as a whole is HIGH');
  assert.deepEqual(r.tickets.map((t) => [t.id, t.risk, t.senior_model]), [['T1', 'LOW', 'sonnet'], ['T2', 'HIGH', 'opus'], ['T3', 'LOW', 'sonnet']]);
  assert.deepEqual(r.tickets[1].reasons, ['auth/session']);
  assert.deepEqual(r.tickets[2].files, ['apps/web/src/lib/utils.test.ts', 'docs/notes.md']);
  assert.deepEqual(risk('Lane: SMALL\n  T1: x\n    Files: src/a.ts\n').tickets.map((t) => t.senior_model), ['sonnet']);
});
