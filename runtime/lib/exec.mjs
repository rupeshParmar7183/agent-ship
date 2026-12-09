// Runs a configured check command and returns its output. The command string comes from
// .claude/ship.config.json (committed project config), never from the agent. Extra arguments from an agent
// are validated to plain path-like tokens and appended without a shell.
import { spawnSync } from 'node:child_process';

export const SAFE_ARG = /^[\w@:./=\\-]+$/;

export function runCommand(commandString, extras, cwd, timeoutMs) {
  const argv = commandString.trim().split(/\s+/);
  const bin = argv.shift();
  const r = spawnSync(bin, [...argv, ...extras], {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32', // npm/pnpm/yarn are .cmd shims on Windows
    maxBuffer: 64 * 1024 * 1024,
    timeout: timeoutMs,
  });
  return { code: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}${r.error ? `\n${r.error.message}\n` : ''}` };
}
