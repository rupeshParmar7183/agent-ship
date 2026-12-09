#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { doctor, init, uninstall, VERSION, PKG_ROOT } from '../src/install.mjs';
import { loadConfig } from '../runtime/lib/config.mjs';

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : args.includes('--version') || args.includes('-v') ? 'version' : 'help';
const flag = (n) => args.includes(n);
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const root = path.resolve(value('--dir') || process.cwd());

const HELP = `agent-ship ${VERSION}: a tech-lead / developer / reviewer / tester workflow for Claude Code

Usage: agent-ship <command> [options]

  init         Install into the current project (safe to re-run; same as update)
  update       Refresh managed files; files you edited are left alone (use --force to overwrite)
  doctor       Check that the install is complete and healthy
  config       Print the resolved configuration (auto-detected + .claude/ship.config.json)
  board        Start the live status board at http://localhost:4173 (--port N, --demo)
  uninstall    Remove what agent-ship installed (keeps your config and work/ files)

Options: --dir <path>  --force  --no-agents-md  --no-claude-md
Docs: https://github.com/ (see README.md in the package)`;

const list = (title, items) => items.length && console.log(`${title}\n${items.map((x) => `  ${x}`).join('\n')}`);

if (cmd === 'help') console.log(HELP);
else if (cmd === 'version') console.log(VERSION);
else if (cmd === 'init' || cmd === 'update') {
  const r = init(root, { force: flag('--force'), agentsMd: !flag('--no-agents-md'), claudeMd: !flag('--no-claude-md') });
  console.log(`agent-ship ${VERSION} installed in ${root}\n`);
  list('Created:', r.created);
  list('Updated:', r.updated);
  list('Left alone (you edited these; --force to overwrite):', r.conflicts);
  list('Notes:', r.notes);
  const checks = Object.entries(r.cfg.checks).filter(([, v]) => v);
  console.log(`\nDetected checks: ${checks.length ? checks.map(([k, v]) => `${k}${typeof v === 'object' ? `(${Object.keys(v).join(',')})` : ''}`).join(', ') : 'none'}`);
  console.log(`\nNext steps:
  1. Review .claude/ship.config.json (checks, sensitive paths, changelog file).
  2. Run \`agent-ship doctor\`, then commit .claude/, AGENTS.md and .gitignore.
  3. In Claude Code, run:  /ship <describe a task>
  4. Watch progress:       agent-ship board   (http://localhost:4173)`);
} else if (cmd === 'doctor') {
  const rows = doctor(root);
  const sym = { ok: '✓', warn: '⚠', fail: '✗' };
  for (const r of rows) console.log(`${sym[r.level]} ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
  process.exit(rows.some((r) => r.level === 'fail') ? 1 : 0);
} else if (cmd === 'config') {
  const { workspaces, checks, ...rest } = loadConfig(root);
  console.log(JSON.stringify({ ...rest, workspaces, checks }, null, 2));
} else if (cmd === 'board') {
  const installed = path.join(root, '.claude', 'ship', 'board.mjs');
  const script = existsSync(installed) ? installed : path.join(PKG_ROOT, 'runtime', 'board.mjs');
  const rest = args.filter((a) => a !== '--dir' && a !== value('--dir'));
  spawn(process.execPath, [script, ...rest], { stdio: 'inherit', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
} else if (cmd === 'uninstall') {
  const r = uninstall(root);
  list('Removed:', r.removed);
  list('Kept:', r.kept);
  list('Notes:', r.notes);
} else {
  console.error(`Unknown command "${cmd}".\n\n${HELP}`);
  process.exit(1);
}
