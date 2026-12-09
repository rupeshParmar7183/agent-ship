// Runs a configured check command and returns its output. The command string comes from
// .claude/ship.config.json (committed project config), never from the agent. Extra arguments from an agent
// are validated to plain path-like tokens and appended without a shell.
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const SAFE_ARG = /^[\w@:./=\\-]+$/;
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;

export function runCommand(commandString, extras, cwd, timeoutMs) {
  const argv = commandString.trim().split(/\s+/);
  const bin = argv.shift();
  // stdout and stderr go to the SAME file descriptor, so lines keep their real order (a test runner's summary is
  // often on stderr and must stay at the end). Colors are switched off to save tokens and keep logs readable.
  const dir = mkdtempSync(path.join(os.tmpdir(), 'agent-ship-run-'));
  const file = path.join(dir, 'out.log');
  const fd = openSync(file, 'w');
  let r;
  try {
    r = spawnSync(bin, [...argv, ...extras], {
      cwd,
      stdio: ['ignore', fd, fd],
      shell: process.platform === 'win32', // npm/pnpm/yarn are .cmd shims on Windows
      timeout: timeoutMs,
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', CI: process.env.CI || 'true' },
    });
  } finally {
    closeSync(fd);
  }
  const output = readFileSync(file, 'utf8').replace(ANSI, '') + (r.error ? `\n${r.error.message}\n` : '');
  rmSync(dir, { recursive: true, force: true });
  return { code: r.status ?? 1, output };
}
