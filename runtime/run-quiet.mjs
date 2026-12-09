#!/usr/bin/env node
// Runs a NAMED check from the project config, saves the full output to work/logs/, and prints only a short tail
// so long logs do not flood an agent's context. The exit code is preserved.
//   node .claude/ship/run-quiet.mjs <check> [workspace] [-- extra args]
//   e.g.  run-quiet.mjs test api -- src/users/users.spec.ts
// Checks come from .claude/ship.config.json (auto-detected from package.json on first run). Agents choose a
// check by name; they never supply the command, so this cannot be used to bypass the guard hooks.
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, checkCommand, projectRoot } from './lib/config.mjs';
import { runCommand, SAFE_ARG } from './lib/exec.mjs';

const argv = process.argv.slice(2);
const dd = argv.indexOf('--');
const head = dd === -1 ? argv : argv.slice(0, dd);
const extras = dd === -1 ? [] : argv.slice(dd + 1);
let tail = null;
const ti = head.indexOf('--tail');
if (ti !== -1) {
  tail = Number(head[ti + 1]) || null;
  head.splice(ti, 2);
}
const [check, workspace] = head;

const root = projectRoot();
const cfg = loadConfig(root);
const refuse = (why) => {
  const names = Object.entries(cfg.checks).filter(([, v]) => v).map(([k, v]) => `${k}${typeof v === 'object' ? ` (${Object.keys(v).join(', ')})` : ''}`);
  console.error(`run-quiet refused: ${why}\nConfigured checks: ${names.join('; ') || 'none (edit .claude/ship.config.json)'}\nUsage: run-quiet.mjs <check> [workspace] [-- extra args]`);
  process.exit(2);
};

if (!check) refuse('no check name given');
const cmd = checkCommand(cfg, check, workspace === '-' ? undefined : workspace);
if (!cmd) refuse(`check "${check}"${workspace ? ` for "${workspace}"` : ''} is not configured`);
if (!extras.every((a) => SAFE_ARG.test(a))) refuse('extra arguments may only contain letters, digits and @ : . / = \\ -');

const started = Date.now();
const { code, output } = runCommand(cmd, extras, root);
const secs = ((Date.now() - started) / 1000).toFixed(1);

const dir = path.join(root, 'work', 'logs');
mkdirSync(dir, { recursive: true });
const slug = `${check}${workspace && workspace !== '-' ? '_' + workspace : ''}`.replace(/\W+/g, '_');
const logPath = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${slug}.log`);
writeFileSync(logPath, output);

const n = tail ?? (code === 0 ? 30 : 80);
const lines = output.trimEnd().split('\n');
console.log(`exit=${code} | ${secs}s | ${lines.length} lines | ${cmd}${extras.length ? ' ' + extras.join(' ') : ''}\nfull log: ${path.relative(root, logPath).split(path.sep).join('/')}`);
if (lines.length > n) console.log(`... (${lines.length - n} earlier lines omitted; read the log for more)`);
console.log(lines.slice(-n).join('\n'));
process.exit(code);
