import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { RUNTIME, makeProject, runNode } from './helpers.mjs';

const VERIFY = path.join(RUNTIME, 'verify.mjs');
const git = (root, ...a) => spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
const put = (root, rel, body = 'x\n') => {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), body);
};
// A repo with one baseline commit on main.
function repo(files = {}) {
  const root = makeProject({ 'package.json': { name: 'v' }, 'src/a.ts': 'a\n', 'src/a.test.ts': 't\n', 'README.md': 'r\n', 'pnpm-lock.yaml': 'lock\n', '.gitignore': 'work/\n', ...files });
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'baseline');
  return root;
}
const verify = (root, ...args) => runNode(VERIFY, args, root);
const json = (root, ...args) => JSON.parse(verify(root, ...args, '--json').stdout);

test('a clean tree passes with LOW risk, with or without a role', () => {
  const root = repo();
  for (const args of [[], ['--role', 'developer'], ['--role', 'tester'], ['--role', 'senior-dev'], ['--role', 'tech-lead']]) {
    const r = verify(root, ...args);
    assert.equal(r.code, 0, args.join(' ') + r.stdout);
    assert.match(r.stdout, /risk of this change: LOW/);
  }
});

test('developer: source edits are fine, secrets are not', () => {
  const root = repo();
  put(root, 'src/a.ts', 'changed\n');
  assert.equal(verify(root, '--role', 'developer').code, 0);
  put(root, 'apps/api/.env', 'SECRET=1\n');
  const r = verify(root, '--role', 'developer');
  assert.equal(r.code, 1);
  assert.match(r.stdout, /✗ apps\/api\/\.env: secrets file changed/);
  put(root, 'apps/api/.env.example', 'SECRET=\n');
  assert.ok(!json(root, '--role', 'developer').violations.some((v) => v.file.endsWith('.env.example')));
});

test('tester: tests only. Source changes are reported file by file', () => {
  const root = repo();
  put(root, 'src/a.test.ts', 'more tests\n');
  put(root, 'tests/e2e/login.spec.ts', 'new\n');
  assert.equal(verify(root, '--role', 'tester').code, 0);
  put(root, 'src/a.ts', 'fixed the bug\n');
  const r = json(root, '--role', 'tester');
  assert.equal(r.ok, false);
  assert.deepEqual(r.violations.map((v) => v.file), ['src/a.ts']);
});

test('tech-lead and senior-dev change no tracked files', () => {
  for (const role of ['tech-lead', 'senior-dev']) {
    const root = repo();
    assert.equal(verify(root, '--role', role).code, 0);
    put(root, 'README.md', 'edited\n');
    const r = verify(root, '--role', role);
    assert.equal(r.code, 1, role);
    assert.match(r.stdout, new RegExp(`the ${role} changes no tracked files`));
  }
});

test('workflow files: a violation for a role, only a warning for a plain check', () => {
  const root = repo();
  put(root, '.claude/ship/hooks/guard-bash.mjs', 'tampered\n');
  put(root, '.github/prompts/ship.prompt.md', 'tampered\n');
  const asRole = json(root, '--role', 'developer');
  assert.equal(asRole.ok, false);
  assert.equal(asRole.violations.length, 2);
  assert.equal(verify(root, '--role', 'developer', '--allow-workflow-changes').code, 0);
  const plain = json(root);
  assert.equal(plain.ok, true);
  assert.equal(plain.warnings.length, 2);
});

test('handoff files must not be tracked, and lockfiles must not change alone', () => {
  const root = repo();
  put(root, 'work/plan.md', 'plan\n'); // ignored: invisible, fine
  assert.equal(verify(root).code, 0);
  git(root, 'add', '-f', 'work/plan.md');
  assert.match(verify(root).stdout, /✗ work\/plan\.md: handoff file is tracked/);
  git(root, 'reset', '-q');
  git(root, 'rm', '-q', '--cached', 'work/plan.md');
  put(root, 'pnpm-lock.yaml', 'hand edited\n');
  assert.match(verify(root).stdout, /lockfile changed without a dependency manifest change/);
  put(root, 'package.json', JSON.stringify({ name: 'v', dependencies: { left: '1' } }));
  assert.equal(verify(root).code, 0, 'a lockfile change together with package.json is normal');
});

test('risk: HIGH for sensitive paths, MEDIUM for many files, and --fail-on-risk turns it into exit 3', () => {
  const root = repo();
  put(root, 'src/auth/login.ts', 'x\n');
  const high = json(root);
  assert.equal(high.risk, 'HIGH');
  assert.match(high.reasons[0], /auth\/session/);
  assert.equal(verify(root).code, 0, 'risk alone is information, not a failure');
  assert.equal(verify(root, '--fail-on-risk', 'HIGH').code, 3);
  const many = repo();
  for (const n of ['a', 'b', 'c', 'd']) put(many, `src/${n}.ts`, 'x\n');
  assert.equal(json(many).risk, 'MEDIUM');
  assert.equal(verify(many, '--fail-on-risk', 'HIGH').code, 0);
  assert.equal(verify(many, '--fail-on-risk', 'MEDIUM').code, 3);
});

test('--base includes committed changes since the merge base (the CI case)', () => {
  const root = repo();
  git(root, 'checkout', '-q', '-b', 'feature');
  put(root, 'apps/web/.env.local', 'S=1\n');
  put(root, 'src/billing/charge.ts', 'x\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'agent work');
  assert.equal(verify(root).code, 0, 'without --base only uncommitted changes count');
  const r = json(root, '--base', 'main');
  assert.equal(r.ok, false);
  assert.ok(r.violations.some((v) => v.file === 'apps/web/.env.local'));
  assert.equal(r.risk, 'HIGH');
  assert.ok(r.changed.includes('src/billing/charge.ts'));
});

test('bad input and non-repositories exit 2 with a clear message', () => {
  const root = repo();
  assert.equal(verify(root, '--role', 'wizard').code, 2);
  assert.match(verify(root, '--role', 'wizard').stderr, /unknown role "wizard"/);
  assert.equal(verify(root, '--fail-on-risk', 'LOW').code, 2);
  assert.equal(verify(root, '--base', 'no-such-branch').code, 2);
  const notGit = makeProject({ 'package.json': {} });
  const r = verify(notGit);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /not a git repository/);
});

test('renames and deletions are seen', () => {
  const root = repo();
  git(root, 'mv', 'src/a.ts', 'src/b.ts');
  assert.deepEqual(json(root, '--role', 'developer').changed, ['src/b.ts']);
  git(root, 'rm', '-q', '-f', 'src/a.test.ts');
  assert.ok(json(root).changed.includes('src/a.test.ts'));
});

test('planner changes no tracked files, and no role may touch ticket files', () => {
  const root = repo();
  assert.equal(verify(root, '--role', 'planner').code, 0);
  put(root, 'src/a.ts', 'changed\n');
  assert.equal(verify(root, '--role', 'planner').code, 1);
  const r2 = repo();
  put(r2, 'docs/ship/x/tickets/T-001-a.md', 'x\n');
  for (const role of ['developer', 'tester', 'planner', 'tech-lead', 'senior-dev']) assert.match(verify(r2, '--role', role).stdout, /ticket files change only through tickets\.mjs/, role);
  assert.equal(verify(r2).code, 0, 'a plain check allows ticket files (the planning commit)');
});
