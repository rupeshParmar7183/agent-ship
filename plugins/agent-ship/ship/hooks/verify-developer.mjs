#!/usr/bin/env node
// SubagentStop hook (matcher: developer). Before the developer may finish, run the configured "typecheck"
// check for the workspace(s) it changed. On failure the developer is sent back to fix it (max 2 retries, then it
// proceeds and the tester reports the failure). Unit tests and lint are the tester's job.
// Skipped when no typecheck check is configured or dependencies are not installed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, checkCommand, projectRoot } from '../lib/config.mjs';
import { runCommand } from '../lib/exec.mjs';

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0);
}

const root = projectRoot();
const cfg = loadConfig(root);
const MAX_RETRIES = 2;

if (!cfg.checks.typecheck) process.exit(0);
if (existsSync(path.join(root, 'package.json')) && !existsSync(path.join(root, 'node_modules'))) process.exit(0);

const status = spawnSync('git', ['status', '--porcelain', '-uall'], { cwd: root, encoding: 'utf8' });
if (status.status !== 0) process.exit(0);
const changed = status.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).trim().replace(/^"|"$/g, ''));
const code = changed.filter((f) => !/\.(md|mdx|txt|rst)$/i.test(f) && !f.startsWith('work/') && !f.startsWith('.claude/'));
if (!code.length) process.exit(0);

// Which typecheck commands to run: one per touched workspace; the root command if nothing matched.
const cmds = new Map();
for (const ws of cfg.workspaces) {
  if (code.some((f) => f.startsWith(`${ws.path}/`))) {
    const c = checkCommand(cfg, 'typecheck', ws.name);
    if (c) cmds.set(ws.name, c);
  }
}
if (!cmds.size) {
  const c = checkCommand(cfg, 'typecheck', undefined);
  if (c) cmds.set('root', c);
}

const failures = [];
for (const [name, cmd] of cmds) {
  const r = runCommand(cmd, [], root, 280_000);
  if (r.code !== 0) failures.push(`--- ${cmd} (${name}) failed ---\n${r.output.trim().split('\n').slice(-40).join('\n')}`);
}
if (!failures.length) process.exit(0);

// Count retries per subagent so we never loop forever.
const counter = path.join(os.tmpdir(), `agent-ship-verify-${String(input.agent_id ?? 'x').replace(/\W/g, '')}.count`);
let tries = 0;
try {
  tries = Number(readFileSync(counter, 'utf8')) || 0;
} catch {
  /* first attempt */
}
if (tries >= MAX_RETRIES) process.exit(0); // give up; the tester will report it
writeFileSync(counter, String(tries + 1));

process.stdout.write(JSON.stringify({ decision: 'block', reason: `Typecheck failed after your changes (attempt ${tries + 1} of ${MAX_RETRIES}). Fix these errors, then finish:\n\n${failures.join('\n\n')}` }));
process.exit(0);
