import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RUNTIME, makeProject, monorepo } from './helpers.mjs';

// Dynamic imports need a file:// URL on Windows (a raw D:\\... path is rejected by the ESM loader).
const { loadConfig, detectPackageManager, checkCommand, agentRole } = await import(pathToFileURL(path.join(RUNTIME, 'lib', 'config.mjs')).href);

test('detects a pnpm monorepo: workspaces and per-workspace checks', () => {
  const cfg = loadConfig(monorepo());
  assert.deepEqual(cfg.workspaces.map((w) => w.name).sort(), ['api', 'web']);
  assert.equal(checkCommand(cfg, 'test', 'api'), 'pnpm --filter @acme/api run test');
  assert.equal(checkCommand(cfg, 'test'), 'pnpm run test');
  assert.equal(checkCommand(cfg, 'build', 'web'), 'pnpm --filter web run build');
  assert.equal(checkCommand(cfg, 'build', 'api'), null, 'api has no build script');
});

test('never picks an auto-fixing lint script, prefers lint:ci', () => {
  const cfg = loadConfig(monorepo());
  assert.equal(checkCommand(cfg, 'lint', 'api'), 'pnpm --filter @acme/api run lint:ci');
  const only = loadConfig(makeProject({ 'package.json': { scripts: { lint: 'eslint . --fix' } } }));
  assert.equal(checkCommand(only, 'lint'), null);
});

test('plain npm project, and the default "no test specified" script is ignored', () => {
  const root = makeProject({ 'package.json': { name: 'solo', scripts: { test: 'echo "Error: no test specified" && exit 1', build: 'tsc' } } });
  assert.equal(detectPackageManager(root), 'npm');
  const cfg = loadConfig(root);
  assert.equal(checkCommand(cfg, 'test'), null);
  assert.equal(checkCommand(cfg, 'build'), 'npm run build');
});

test('yarn/bun workspaces via package.json', () => {
  const root = makeProject({
    'package.json': { name: 'm', workspaces: ['packages/*'] },
    'yarn.lock': '',
    'packages/core/package.json': { name: '@m/core', scripts: { test: 'vitest' } },
  });
  const cfg = loadConfig(root);
  assert.equal(detectPackageManager(root), 'yarn');
  assert.equal(checkCommand(cfg, 'test', 'core'), 'yarn workspace @m/core run test');
});

test('project config file overrides detection, and false disables a check', () => {
  const root = monorepo();
  const cfg0 = loadConfig(root);
  assert.ok(cfg0.checks.build);
  const root2 = makeProject({
    'package.json': { name: 'x', scripts: { test: 'jest', build: 'tsc' } },
    '.claude/ship.config.json': { checks: { test: 'make test', build: false }, changelog: 'CHANGELOG.md', risk: { maxSmallFiles: 5 } },
  });
  const cfg = loadConfig(root2);
  assert.equal(checkCommand(cfg, 'test'), 'make test');
  assert.equal(checkCommand(cfg, 'build'), null);
  assert.equal(cfg.changelog, 'CHANGELOG.md');
  assert.equal(cfg.risk.maxSmallFiles, 5);
  assert.ok(cfg.risk.sensitive.length > 0, 'defaults survive a partial risk override');
});

test('agentRole normalizes project and plugin agent names', () => {
  assert.equal(agentRole('ship-tester'), 'tester');
  assert.equal(agentRole('agent-ship:ship-senior-dev'), 'senior-dev');
  assert.equal(agentRole(undefined), '');
});
