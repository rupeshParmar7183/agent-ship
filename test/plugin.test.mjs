import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PKG } from './helpers.mjs';

const build = spawnSync(process.execPath, [path.join(PKG, 'scripts', 'build-plugin.mjs')], { encoding: 'utf8' });
const plugin = path.join(PKG, 'plugins', 'agent-ship');
const files = (d) => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? files(path.join(d, n)) : [path.join(d, n)]));

test('plugin builds', () => {
  assert.equal(build.status, 0, build.stderr);
});

test('plugin has the manifest, hooks and the same agents/commands/skills as the installer', () => {
  const manifest = JSON.parse(readFileSync(path.join(plugin, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(manifest.name, 'agent-ship');
  const hooks = JSON.parse(readFileSync(path.join(plugin, 'hooks', 'hooks.json'), 'utf8')).hooks;
  assert.equal(hooks.PreToolUse.length, 2);
  assert.equal(hooks.SubagentStop[0].matcher, 'agent-ship:ship-developer');
  for (const e of Object.values(hooks).flat()) for (const h of e.hooks) assert.match(h.command, /\$\{CLAUDE_PLUGIN_ROOT\}\/ship\/hooks\//);
  for (const f of ['agents/ship-tech-lead.md', 'agents/ship-tester.md', 'commands/ship.md', 'skills/ship-triage/SKILL.md', 'ship/risk-check.mjs', 'ship/run-quiet.mjs']) {
    assert.ok(statSync(path.join(plugin, f)).isFile(), f);
  }
});

test('plugin prompts point at the plugin copy of the tools, never at .claude/ship', () => {
  for (const f of files(plugin).filter((x) => x.endsWith('.md'))) {
    const t = readFileSync(f, 'utf8');
    assert.doesNotMatch(t, /\{\{/, `${f} has unrendered placeholders`);
    assert.doesNotMatch(t, /node \.claude\/ship\//, `${f} references the project install path`);
  }
  assert.match(readFileSync(path.join(plugin, 'commands', 'ship.md'), 'utf8'), /\$\{CLAUDE_PLUGIN_ROOT\}\/ship\/risk-check\.mjs/);
});

test('marketplace manifest has the required fields and points at the plugin', () => {
  const m = JSON.parse(readFileSync(path.join(PKG, '.claude-plugin', 'marketplace.json'), 'utf8'));
  assert.ok(m.name && m.owner?.name && Array.isArray(m.plugins));
  assert.equal(m.plugins[0].source, './plugins/agent-ship');
  assert.equal(m.plugins[0].name, 'agent-ship');
});
