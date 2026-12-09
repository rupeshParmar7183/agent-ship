#!/usr/bin/env node
// Builds the Claude Code plugin (plugins/agent-ship) and the marketplace manifest from the same templates the
// installer uses. Run `npm run build:plugin`; CI fails if the committed output is out of date.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PKG_ROOT, VERSION, hooksFor, plan } from '../src/install.mjs';
import { DEFAULTS } from '../runtime/lib/config.mjs';

const out = path.join(PKG_ROOT, 'plugins', 'agent-ship');
rmSync(out, { recursive: true, force: true });

// Plugin mode: the config is read from the user's project at runtime (auto-detected, or .claude/ship.config.json).
const cfg = { ...DEFAULTS, project: 'this project', instructionFiles: ['AGENTS.md', 'CLAUDE.md'], changelog: null };
for (const [rel, content] of plan(PKG_ROOT, cfg, 'plugin')) {
  const target = path.join(out, rel);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}
const write = (p, obj) => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
};
write(path.join(out, '.claude-plugin', 'plugin.json'), {
  name: 'agent-ship',
  description: 'Tech lead, developer, senior dev and tester workflow with a /ship coordinator, guard hooks and a live status board.',
  version: VERSION,
  author: { name: 'agent-ship contributors' },
});
write(path.join(out, 'hooks', 'hooks.json'), { hooks: hooksFor('plugin') });
write(path.join(PKG_ROOT, '.claude-plugin', 'marketplace.json'), {
  name: 'agent-ship',
  description: 'A staged AI coding workflow for Claude Code: tech lead, developer, senior dev and tester with guard hooks and a live status board.',
  owner: { name: 'agent-ship contributors' },
  plugins: [{ name: 'agent-ship', source: './plugins/agent-ship', description: 'Staged AI coding workflow: triage, build, review, test.' }],
});
console.log(`Plugin written to ${path.relative(PKG_ROOT, out)} (version ${VERSION})`);
