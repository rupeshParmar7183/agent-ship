import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { PKG, monorepo, runCli } from './helpers.mjs';

const read = (root, rel) => readFileSync(path.join(root, rel), 'utf8');
const has = (root, rel) => existsSync(path.join(root, rel));
const walk = (d) => readdirSync(d).flatMap((n) => (statSync(path.join(d, n)).isDirectory() ? walk(path.join(d, n)) : [path.join(d, n)]));

// A strict-enough check of YAML frontmatter: a bare ": " inside a value is invalid YAML unless the value is quoted.
function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split('\n')) {
    if (/^\s+- \S/.test(line)) continue; // an item of a YAML list (for example skills)
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    assert.ok(kv, `frontmatter line is not "key: value": ${line}`);
    const [, k, v] = kv;
    const quoted = /^".*"$/.test(v) && JSON.parse(v) !== undefined;
    assert.ok(quoted || /^(true|false)$/.test(v) || !/: /.test(v), `unquoted value contains ": " (invalid YAML): ${line}`);
    out[k] = quoted ? JSON.parse(v) : v;
  }
  return out;
}

const EXPECTED = {
  copilot: ['.github/prompts/ship.prompt.md', '.github/agents/ship-tech-lead.agent.md', '.github/agents/ship-developer.agent.md', '.github/agents/ship-senior-dev.agent.md', '.github/agents/ship-tester.agent.md', '.github/copilot-instructions.md'],
  cursor: ['.cursor/rules/agent-ship.mdc', '.cursor/commands/ship.md'],
  gemini: ['.gemini/commands/ship.toml', 'GEMINI.md'],
  codex: ['.agents/skills/ship/SKILL.md'],
  generic: ['.claude/ship/portable/ship.md', '.claude/ship/portable/roles/tester.md'],
};

test('every tool gets its entry points, with the shared runtime and portable roles', () => {
  for (const [tool, files] of Object.entries(EXPECTED)) {
    const root = monorepo();
    const r = runCli(['init', '--tools', tool], root);
    assert.equal(r.code, 0, `${tool}: ${r.stderr}`);
    for (const f of files) assert.ok(has(root, f), `${tool}: missing ${f}`);
    for (const f of ['.claude/ship/verify.mjs', '.claude/ship/risk-check.mjs', '.claude/ship/portable/ship.md', '.claude/ship/portable/roles/developer.md']) assert.ok(has(root, f), `${tool}: missing shared ${f}`);
    assert.ok(!has(root, '.claude/agents'), `${tool}: Claude-only files must not be installed without the claude tool`);
    assert.ok(!has(root, '.claude/settings.json'), `${tool}: Claude hooks must not be installed without the claude tool`);
  }
});

test('generated files are well formed: valid frontmatter, no leftover placeholders, TOML is balanced', () => {
  const root = monorepo();
  assert.equal(runCli(['init', '--tools', 'all', '--ci', 'github'], root).code, 0);
  for (const f of ['.github', '.cursor', '.gemini', '.agents', '.claude/agents', '.claude/commands', '.claude/skills', '.claude/ship/portable'].flatMap((d) => (has(root, d) ? walk(path.join(root, d)) : []))) {
    const rel = path.relative(root, f);
    const text = readFileSync(f, 'utf8');
    if (!rel.endsWith('.yml')) assert.doesNotMatch(text.replace(/\{\{args\}\}/g, ''), /\{\{[A-Z_]+\}\}/, `${rel} has an unrendered placeholder`);
    if (/\.(md|mdc)$/.test(rel) && text.startsWith('---\n')) frontmatter(text);
  }
  const toml = read(root, '.gemini/commands/ship.toml');
  assert.match(toml, /^description = ".*"\nprompt = '''\n/);
  assert.ok(toml.trimEnd().endsWith("'''"));
  assert.equal(toml.split("'''").length - 1, 2, "exactly one literal multi-line string, so the body must not contain '''");
  assert.equal(toml.split('{{args}}').length - 1, 1, 'the task is injected exactly once');
  assert.ok(!read(root, '.cursor/commands/ship.md').startsWith('---'), 'Cursor commands are plain Markdown without frontmatter');
  assert.equal(frontmatter(read(root, '.cursor/rules/agent-ship.mdc')).alwaysApply, 'true');
  assert.equal(frontmatter(read(root, '.agents/skills/ship/SKILL.md')).name, 'ship');
  for (const role of ['tech-lead', 'developer', 'senior-dev', 'tester']) {
    const fm = frontmatter(read(root, `.github/agents/ship-${role}.agent.md`));
    assert.equal(fm.name, `ship-${role}`);
    assert.ok(fm.description.length > 10);
  }
  assert.match(read(root, '.github/workflows/agent-ship-verify.yml'), /verify\.mjs --base origin\/\$\{\{ github\.base_ref \}\}/);
});

test('the portable procedure checks every role and keeps the workflow semantics', () => {
  const root = monorepo();
  runCli(['init', '--tools', 'generic'], root);
  const ship = read(root, '.claude/ship/portable/ship.md');
  for (const role of ['tech-lead', 'developer', 'senior-dev', 'tester']) assert.ok(ship.includes(`verify --role ${role}`) || ship.includes(`verify.mjs --role <role>`), role);
  for (const word of ['ESCALATE:', 'STUCK:', 'VERDICT: CHANGES', 'RESULT: FAIL', 'awaiting-approval', 'risk-check.mjs', 'Never push, merge']) assert.ok(ship.includes(word), word);
});

test('portable roles carry the same contract as the Claude Code agents (drift guard)', () => {
  const claude = (n) => readFileSync(path.join(PKG, 'templates/agents', `ship-${n}.md`), 'utf8');
  const portable = (n) => readFileSync(path.join(PKG, 'templates/portable/roles', `${n}.md`), 'utf8');
  const contract = { 'tech-lead': ['Files:', 'Acceptance criteria', 'Docs to update', 'Open questions'], developer: ['ESCALATE:', 'STUCK:', 'work/dev-notes.md', 'run-quiet'], 'senior-dev': ['VERDICT: APPROVE', 'VERDICT: CHANGES', 'BLOCKER', 'work/review.md'], tester: ['RESULT: PASS', 'RESULT: FAIL', 'work/test-report.md', 'STUCK:'] };
  for (const [role, tokens] of Object.entries(contract)) for (const t of tokens) {
    assert.ok(claude(role).includes(t), `Claude ${role} lost "${t}"`);
    assert.ok(portable(role).includes(t), `portable ${role} lost "${t}"`);
  }
});

test('Claude-only stays the default and is unchanged by the adapters', () => {
  const root = monorepo();
  runCli(['init'], root);
  assert.ok(has(root, '.claude/agents/ship-developer.md'));
  assert.ok(!has(root, '.github') && !has(root, '.cursor') && !has(root, '.gemini') && !has(root, 'GEMINI.md') && !has(root, '.claude/ship/portable'));
  assert.deepEqual(JSON.parse(read(root, '.claude/ship.config.json')).tools ?? ['claude'], ['claude']);
});

test('tools can be combined, are remembered by update, and doctor is clean', () => {
  const root = monorepo();
  runCli(['init', '--tools', 'claude,copilot'], root);
  assert.deepEqual(JSON.parse(read(root, '.claude/ship.config.json')).tools, ['claude', 'copilot']);
  assert.ok(has(root, '.claude/agents/ship-tester.md') && has(root, '.github/agents/ship-tester.agent.md'));
  const upd = runCli(['update'], root);
  assert.doesNotMatch(upd.stdout, /Created:|Removed/, 'update keeps the remembered tools');
  const d = runCli(['doctor'], root);
  assert.equal(d.code, 0, d.stdout);
  assert.doesNotMatch(d.stdout, /✗/);
  assert.match(d.stdout, /tools {2}\(claude, copilot\)/);
  assert.match(d.stdout, /⚠ non-Claude tools have no live guard hooks/);
});

test('your own text in copilot-instructions.md and GEMINI.md survives init, update and uninstall', () => {
  const root = monorepo();
  mkdirSync(path.join(root, '.github'), { recursive: true });
  writeFileSync(path.join(root, '.github/copilot-instructions.md'), '# Copilot instructions\n\nAnswer in British English.\n');
  writeFileSync(path.join(root, 'GEMINI.md'), '# My notes\n\nPrefer small diffs.\n');
  runCli(['init', '--tools', 'copilot,gemini'], root);
  runCli(['update'], root);
  assert.match(read(root, '.github/copilot-instructions.md'), /British English[\s\S]*agent-ship:start/);
  assert.match(read(root, 'GEMINI.md'), /Prefer small diffs[\s\S]*agent-ship:start/);
  assert.equal((read(root, 'GEMINI.md').match(/agent-ship:start/g) || []).length, 1, 'one block, no duplicates');
  runCli(['uninstall'], root);
  assert.match(read(root, '.github/copilot-instructions.md'), /British English/);
  assert.doesNotMatch(read(root, '.github/copilot-instructions.md'), /agent-ship/);
  assert.match(read(root, 'GEMINI.md'), /Prefer small diffs/);
  assert.ok(!has(root, '.github/agents') && !has(root, '.github/prompts'), 'empty tool folders are removed');
});

test('files agent-ship created alone are deleted on uninstall, and tool switching cleans up', () => {
  const root = monorepo();
  runCli(['init', '--tools', 'copilot,gemini'], root);
  assert.ok(has(root, 'GEMINI.md') && has(root, '.github/copilot-instructions.md'));
  const sw = runCli(['init', '--tools', 'cursor'], root);
  assert.match(sw.stdout, /Removed \(no longer wanted\)/);
  assert.ok(!has(root, '.github') && !has(root, 'GEMINI.md') && !has(root, '.gemini'), 'deselected tools are cleaned up');
  assert.ok(has(root, '.cursor/commands/ship.md'));
  runCli(['uninstall'], root);
  assert.ok(!has(root, '.cursor') && !has(root, '.claude/ship'), 'uninstall removes everything it installed');
});

test('an unknown tool is rejected with a clear message and nothing is installed', () => {
  const root = monorepo();
  const r = runCli(['init', '--tools', 'vim'], root);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /unknown tool\(s\): vim/);
  assert.ok(!has(root, '.claude/ship'));
});

test('--ci github adds a pull-request check and --ci none removes it', () => {
  const root = monorepo();
  runCli(['init', '--tools', 'copilot', '--ci', 'github'], root);
  assert.ok(has(root, '.github/workflows/agent-ship-verify.yml'));
  runCli(['update', '--ci', 'none'], root);
  assert.ok(!has(root, '.github/workflows/agent-ship-verify.yml'));
});
