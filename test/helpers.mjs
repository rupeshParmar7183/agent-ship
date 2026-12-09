import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PKG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const RUNTIME = path.join(PKG, 'runtime');
export const CLI = path.join(PKG, 'bin', 'agent-ship.mjs');

// Creates a temp project from { "relative/path": "contents" } and returns its absolute path.
export function makeProject(files = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'agent-ship-test-'));
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    writeFileSync(path.join(root, rel), typeof body === 'string' ? body : JSON.stringify(body, null, 2));
  }
  return root;
}

export const monorepo = () =>
  makeProject({
    'package.json': { name: 'acme', scripts: { test: 'turbo run test', typecheck: 'turbo run typecheck', build: 'turbo run build' } },
    'pnpm-workspace.yaml': 'packages:\n  - "apps/*"\n',
    'pnpm-lock.yaml': '',
    'apps/api/package.json': { name: '@acme/api', scripts: { test: 'jest', typecheck: 'tsc --noEmit', lint: 'eslint . --fix', 'lint:ci': 'eslint .' } },
    'apps/web/package.json': { name: 'web', scripts: { test: 'vitest run', build: 'next build' } },
  });

// Runs a script file with JSON on stdin, as Claude Code does for hooks.
export function runHook(script, input, root, extraEnv = {}) {
  const r = spawnSync(process.execPath, [script], {
    input: JSON.stringify(input),
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...extraEnv },
  });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function runNode(script, args, root, extraEnv = {}) {
  const r = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root, ...extraEnv } });
  return { code: r.status, stdout: r.stdout, stderr: r.stderr };
}

export const runCli = (args, root) => runNode(CLI, [...args, '--dir', root], root);

// git init (optionally with a baseline commit of everything currently in the project).
export function gitInit(root, commit = false) {
  const git = (...a) => spawnSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...a], { cwd: root, encoding: 'utf8' });
  git('init', '-q');
  if (commit) {
    git('add', '-A');
    git('commit', '-q', '-m', 'baseline');
  }
}
