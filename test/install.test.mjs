import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { makeProject, monorepo, runCli, runNode } from './helpers.mjs';

const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8');
const MANAGED = ['.claude/agents/ship-tech-lead.md', '.claude/agents/ship-developer.md', '.claude/agents/ship-senior-dev.md', '.claude/agents/ship-tester.md', '.claude/commands/ship.md', '.claude/skills/ship-triage/SKILL.md', '.claude/ship/risk-check.mjs', '.claude/ship/hooks/guard-bash.mjs'];

test('init installs everything and wires hooks, AGENTS.md, .gitignore', () => {
  const root = monorepo();
  const r = runCli(['init'], root);
  assert.equal(r.code, 0, r.stderr);
  for (const f of MANAGED) assert.ok(existsSync(path.join(root, f)), f);
  const settings = JSON.parse(read(root, '.claude/settings.json'));
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.equal(settings.hooks.SubagentStop[0].matcher, 'ship-developer');
  assert.match(read(root, 'AGENTS.md'), /agent-ship:start/);
  assert.match(read(root, '.gitignore'), /^work\/$/m);
  const cfg = JSON.parse(read(root, '.claude/ship.config.json'));
  assert.equal(cfg.checks.test.api, 'pnpm --filter @acme/api run test');
  assert.doesNotMatch(read(root, '.claude/agents/ship-tech-lead.md'), /\{\{/, 'no unrendered placeholders');
});

test('init is idempotent and doctor is clean afterwards', () => {
  const root = monorepo();
  runCli(['init'], root);
  const second = runCli(['init'], root);
  assert.equal(second.code, 0);
  assert.doesNotMatch(second.stdout, /Created:/);
  const d = runCli(['doctor'], root);
  assert.equal(d.code, 0, d.stdout);
  assert.doesNotMatch(d.stdout, /✗/);
  assert.doesNotMatch(d.stdout, /⚠ managed files match this version/, 'no drift right after install');
});

test('existing CLAUDE.md gets the @AGENTS.md import; without CLAUDE.md nothing is added', () => {
  const withClaude = monorepo();
  writeFileSync(path.join(withClaude, 'CLAUDE.md'), '# Mine\nKeep me.\n');
  runCli(['init'], withClaude);
  assert.match(read(withClaude, 'CLAUDE.md'), /Keep me\./);
  assert.match(read(withClaude, 'CLAUDE.md'), /@AGENTS\.md/);
  const without = monorepo();
  runCli(['init'], without);
  assert.ok(!existsSync(path.join(without, 'CLAUDE.md')));
  const skip = monorepo();
  writeFileSync(path.join(skip, 'CLAUDE.md'), '# Mine\n');
  runCli(['init', '--no-agents-md'], skip);
  assert.doesNotMatch(read(skip, 'CLAUDE.md'), /@AGENTS/);
  assert.ok(!existsSync(path.join(skip, 'AGENTS.md')));
});

test('user hooks and AGENTS.md content survive init, update and uninstall', () => {
  const root = monorepo();
  writeFileSync(path.join(root, 'AGENTS.md'), '# Team rules\n\nBe kind.\n');
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  const mine = { hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo mine' }] }] }, permissions: { allow: ['Bash(ls)'] } };
  writeFileSync(path.join(root, '.claude/settings.json'), JSON.stringify(mine));
  runCli(['init'], root);
  runCli(['update'], root);
  let s = JSON.parse(read(root, '.claude/settings.json'));
  assert.equal(s.hooks.PreToolUse.length, 3, 'mine + two of ours, no duplicates after update');
  assert.deepEqual(s.permissions, mine.permissions);
  assert.match(read(root, 'AGENTS.md'), /Be kind\./);
  runCli(['uninstall'], root);
  s = JSON.parse(read(root, '.claude/settings.json'));
  assert.equal(s.hooks.PreToolUse.length, 1);
  assert.equal(s.hooks.PreToolUse[0].hooks[0].command, 'echo mine');
  assert.equal(s.hooks.SubagentStop, undefined);
  assert.match(read(root, 'AGENTS.md'), /Be kind\./);
  assert.doesNotMatch(read(root, 'AGENTS.md'), /agent-ship/);
});

test('update leaves user-edited files alone unless --force; unmodified files are refreshed', () => {
  const root = monorepo();
  runCli(['init'], root);
  const edited = path.join(root, '.claude/agents/ship-developer.md');
  writeFileSync(edited, `${read(root, '.claude/agents/ship-developer.md')}\nMy custom rule.\n`);
  const u = runCli(['update'], root);
  assert.match(u.stdout, /Left alone/);
  assert.match(read(root, '.claude/agents/ship-developer.md'), /My custom rule\./);
  assert.match(runCli(['doctor'], root).stdout, /managed files match this version/);
  runCli(['update', '--force'], root);
  assert.doesNotMatch(read(root, '.claude/agents/ship-developer.md'), /My custom rule\./);
});

test('config changes flow into the rendered prompts (changelog row)', () => {
  const root = monorepo();
  runCli(['init'], root);
  const cfgPath = path.join(root, '.claude/ship.config.json');
  writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf8')), changelog: 'docs/CHANGELOG.md' }));
  runCli(['update'], root);
  assert.match(read(root, '.claude/agents/ship-developer.md'), /docs\/CHANGELOG\.md/);
});

test('uninstall removes managed files, keeps edited ones, config and work/', () => {
  const root = monorepo();
  runCli(['init'], root);
  writeFileSync(path.join(root, '.claude/agents/ship-tester.md'), 'my own tester');
  const r = runCli(['uninstall'], root);
  assert.equal(r.code, 0);
  assert.ok(!existsSync(path.join(root, '.claude/commands/ship.md')));
  assert.ok(!existsSync(path.join(root, '.claude/ship')));
  assert.equal(read(root, '.claude/agents/ship-tester.md'), 'my own tester');
  assert.ok(existsSync(path.join(root, '.claude/ship.config.json')));
  assert.match(r.stdout, /modified by you/);
});

test('doctor fails clearly when nothing is installed', () => {
  const root = monorepo();
  const r = runCli(['doctor'], root);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /run `agent-ship init`/);
});

test('installed scripts work from the installed location (end-to-end smoke)', () => {
  const root = monorepo();
  runCli(['init'], root);
  mkdirSync(path.join(root, 'work'), { recursive: true });
  const r = runNode(path.join(root, '.claude/ship/status.mjs'), ['init', 'Smoke', 'ship/smoke'], root);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(runCli(['config'], root).stdout).project, 'acme');
});

test('triage.notes and review.notes are rendered into the skill and the reviewer prompt', () => {
  const root = monorepo();
  runCli(['init'], root);
  assert.doesNotMatch(read(root, '.claude/skills/ship-triage/SKILL.md'), /Project-specific rules/, 'nothing rendered without notes');
  const cfgPath = path.join(root, '.claude/ship.config.json');
  const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'));
  writeFileSync(cfgPath, JSON.stringify({ ...cfg, triage: { notes: ['Anything touching billing.ts is FULL'] }, review: { notes: ['Guests must never see tracked data'] } }));
  runCli(['update'], root);
  assert.match(read(root, '.claude/skills/ship-triage/SKILL.md'), /## Project-specific rules\n- Anything touching billing\.ts is FULL/);
  assert.match(read(root, '.claude/agents/ship-senior-dev.md'), /- Fit with the project's conventions\n   - Guests must never see tracked data/);
  assert.doesNotMatch(read(root, '.claude/agents/ship-senior-dev.md'), /\{\{/);
  assert.match(runCli(['doctor'], root).stdout, /✓ managed files match this version/);
});

test('changelog guidance is consistent: the developer follows the plan, the planner knows when to list it', () => {
  const root = monorepo();
  runCli(['init'], root);
  assert.doesNotMatch(read(root, '.claude/agents/ship-tech-lead.md'), /keeps a changelog/, 'nothing without a changelog');
  const cfgPath = path.join(root, '.claude/ship.config.json');
  writeFileSync(cfgPath, JSON.stringify({ ...JSON.parse(readFileSync(cfgPath, 'utf8')), changelog: 'docs/CHANGELOG.md' }));
  runCli(['update'], root);
  assert.match(read(root, '.claude/agents/ship-developer.md'), /If the plan's "Docs to update" lists the changelog/);
  assert.match(read(root, '.claude/agents/ship-developer.md'), /Do not add a row the plan did not ask for/);
  assert.match(read(root, '.claude/agents/ship-tech-lead.md'), /keeps a changelog \(`docs\/CHANGELOG\.md`\)/);
  assert.doesNotMatch(read(root, '.claude/agents/ship-tech-lead.md'), /\{\{/);
});
