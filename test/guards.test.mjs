import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { RUNTIME, makeProject, runHook } from './helpers.mjs';

const BASH = path.join(RUNTIME, 'hooks', 'guard-bash.mjs');
const FILES = path.join(RUNTIME, 'hooks', 'guard-files.mjs');
const root = makeProject({ 'package.json': { name: 'g' } });

const bash = (agent, command) => runHook(BASH, { agent_type: agent, tool_input: { command } }, root).code;
const file = (agent, rel) => runHook(FILES, { agent_type: agent, cwd: root, tool_input: { file_path: path.join(root, rel) } }, root).code;

const BLOCK = 2;
const OK = 0;

test('guard-bash: rules for everyone (main session)', () => {
  const cases = [
    ['pnpm run test', OK],
    ['git commit -m hi', OK],
    ['rm -rf dist', OK],
    ['pnpm drizzle-kit push', BLOCK],
    ['npx prisma db push', BLOCK],
    ['git push --force origin x', BLOCK],
    ['git push -f', BLOCK],
    ['rm -rf /', BLOCK],
    ['rm -rf ~', BLOCK],
    ['psql -c "DROP TABLE users"', BLOCK],
    ['npx prisma migrate reset', BLOCK],
  ];
  for (const [cmd, want] of cases) assert.equal(bash('', cmd), want, `main: ${cmd}`);
});

test('guard-bash: extra rules for any subagent', () => {
  const cases = [
    ['git status --short', OK],
    ['git diff HEAD', OK],
    ['npx prisma migrate dev --create-only', BLOCK],
    ['git commit -m x', BLOCK],
    ['git add -A', BLOCK],
    ['git checkout main', BLOCK],
    ['pnpm db:migrate', BLOCK],
    ['pnpm seed:users', BLOCK],
    ['cat .env', BLOCK],
    ['cat .env.example', OK],
  ];
  for (const [cmd, want] of cases) assert.equal(bash('ship-developer', cmd), want, `developer: ${cmd}`);
  assert.equal(bash('agent-ship:ship-tester', 'git commit -m x'), BLOCK, 'plugin-scoped names are normalized');
});

test('guard-bash: the reviewer is read-only', () => {
  const cases = [
    ['git diff main...HEAD', OK],
    ['git log --oneline | head -5', OK],
    ['grep -rn foo src 2>/dev/null', OK],
    ['echo hi > x.txt', BLOCK],
    ['pnpm test', BLOCK],
    ['sed -i s/a/b/ f.ts', BLOCK],
    ['find . -name x -delete', BLOCK],
    ['git branch -D x', BLOCK],
  ];
  for (const [cmd, want] of cases) assert.equal(bash('ship-senior-dev', cmd), want, `reviewer: ${cmd}`);
});

test('guard-bash: reviewer false positives seen in a real run are now allowed', () => {
  const allowed = [
    'grep -n -i -B2 -A4 "recent-changes\\|changelog\\|significant" CLAUDE.md AGENTS.md 2>/dev/null; cat docs/x.md',
    'grep -rn "a|b" src',
    'cat work/review.md; echo ---; cat work/plan.md; echo ---; git status; git branch -a; git log --oneline -5',
    'git branch -a && git status --porcelain --ignored && cat work/dev-notes.md',
    'git branch --list "feat/*"',
    'git branch --contains abc123',
    'git for-each-ref --format=%(refname) refs/heads',
    "echo 'a;b' | sort | uniq",
    'cd /tmp/proj/apps/web/src/lib && cat difficulty-summary.ts difficulty-summary.test.ts',
    'cd apps/web && git diff --stat && which node',
  ];
  for (const cmd of allowed) assert.equal(bash('ship-senior-dev', cmd), OK, cmd);
});

test('guard-bash: loosened reviewer rules still block writes and tricks', () => {
  const blocked = [
    'git branch newbranch',
    'git branch -D old',
    'git branch -m a b',
    'git branch --set-upstream-to=origin/x',
    'cat $(echo /etc/passwd)',
    'cat `whoami`',
    'echo x > f',
    'echo x | tee f',
    'grep "a" f; rm -rf build',
    'grep "a|b" f && git commit -m x',
    "echo 'ok' ; sed -i s/a/b/ f.ts",
    'git stash list; git stash pop',
    'cd /tmp/x && rm -rf build',
    'cd apps && git commit -m x',
    'cd /tmp/x && echo hi > f',
  ];
  for (const cmd of blocked) assert.equal(bash('ship-senior-dev', cmd), BLOCK, cmd);
  assert.equal(bash('', 'rm -rf / ; echo "hi"'), BLOCK, 'segments after quotes are still inspected');
});

test('guard-bash: project config can add blocked commands', () => {
  const r = makeProject({ 'package.json': {}, '.claude/ship.config.json': { guards: { extraBlockedForAll: [{ pattern: 'terraform\\s+apply', reason: 'infra changes need a human' }] } } });
  const res = runHook(BASH, { tool_input: { command: 'terraform apply -auto-approve' } }, r);
  assert.equal(res.code, BLOCK);
  assert.match(res.stderr, /infra changes need a human/);
});

test('guard-bash: malformed input never blocks', () => {
  const r = runHook(BASH, 'not json', root);
  assert.equal(r.code, OK);
});

test('guard-files: secrets are protected for everyone', () => {
  assert.equal(file('', 'apps/api/.env'), BLOCK);
  assert.equal(file('', 'apps/api/.env.production'), BLOCK);
  assert.equal(file('', 'apps/api/.env.example'), OK);
  assert.equal(file('', 'src/index.ts'), OK);
});

test('guard-files: role limits', () => {
  const cases = [
    ['ship-tech-lead', 'work/plan.md', OK],
    ['ship-tech-lead', 'src/x.ts', BLOCK],
    ['ship-senior-dev', 'work/review.md', OK],
    ['ship-senior-dev', 'src/x.ts', BLOCK],
    ['ship-tester', 'work/test-report.md', OK],
    ['ship-tester', 'src/users/users.spec.ts', OK],
    ['ship-tester', 'web/Button.test.tsx', OK],
    ['ship-tester', 'tests/integration/a.py', OK],
    ['ship-tester', 'pkg/users_test.go', OK],
    ['ship-tester', 'src/users/users.service.ts', BLOCK],
    ['ship-tester', 'README.md', BLOCK],
    ['ship-developer', 'src/users/users.service.ts', OK],
    ['ship-developer', 'work/dev-notes.md', OK],
    ['ship-developer', 'work/plan.md', BLOCK],
    ['ship-developer', 'work/review.md', BLOCK],
    ['ship-developer', '.claude/agents/ship-tester.md', BLOCK],
    ['ship-developer', 'pnpm-lock.yaml', BLOCK],
    ['ship-developer', '.git/config', BLOCK],
  ];
  for (const [agent, rel, want] of cases) assert.equal(file(agent, rel), want, `${agent} -> ${rel}`);
  const outside = runHook(FILES, { agent_type: 'ship-developer', cwd: root, tool_input: { file_path: '/etc/passwd' } }, root);
  assert.equal(outside.code, BLOCK, 'outside the project');
});

test('planner role: writes only its plan file; no subagent edits ticket files or changes tickets', () => {
  const rel = (agent, f) => file(agent, f);
  assert.equal(rel('ship-planner', 'work/initiative-plan.md'), OK);
  assert.equal(rel('ship-planner', 'src/a.ts'), BLOCK);
  assert.equal(rel('ship-planner', 'docs/ship/check-in/tickets/T-001-x.md'), BLOCK);
  for (const agent of ['ship-developer', 'ship-tester', 'ship-tech-lead', 'ship-senior-dev']) assert.equal(rel(agent, 'docs/ship/check-in/initiative.md'), BLOCK, agent);
  assert.equal(file('', 'docs/ship/check-in/initiative.md'), OK, 'the coordinator may');
  for (const c of ['node .claude/ship/tickets.mjs mark T-001 done', 'node .claude/ship/tickets.mjs add x "y"', 'node .claude/ship/tickets.mjs import work/p.md', 'node .claude/ship/tickets.mjs init z']) assert.equal(bash('ship-developer', c), BLOCK, c);
  for (const c of ['node .claude/ship/tickets.mjs next', 'node .claude/ship/tickets.mjs show T-001 --json', 'node .claude/ship/tickets.mjs trace']) assert.equal(bash('ship-developer', c), OK, c);
  assert.equal(bash('', 'node .claude/ship/tickets.mjs mark T-001 built'), OK, 'the coordinator may');
});
