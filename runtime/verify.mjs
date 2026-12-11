#!/usr/bin/env node
// Tool-independent safety net: checks the ACTUAL changes in git against the workflow rules.
// Claude Code enforces these rules with hooks while an agent works. Other AI tools have no such hooks, so run this
// after each role (the portable /ship procedure does), as a git hook, or in CI for pull requests from any tool.
//
//   node .claude/ship/verify.mjs [--role planner|tech-lead|developer|senior-dev|tester] [--base REF]
//                                [--fail-on-risk HIGH|MEDIUM] [--allow-workflow-changes] [--json]
//
// Without --base it looks at uncommitted changes (what a role just did). With --base REF it also includes everything
// committed since the merge base with REF (for CI and a final check of a whole branch).
// Exit codes: 0 ok, 1 rule violations, 2 cannot run (not a git repository, bad arguments), 3 --fail-on-risk reached.
// Note: handoff files in work/ are gitignored, so they are not visible here; only tracked work/ files are flagged.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { loadConfig, compile, sensitiveRules, projectRoot } from './lib/config.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const ROLES = ['planner', 'tech-lead', 'developer', 'senior-dev', 'tester'];
const role = value('--role');
const base = value('--base');
const failOn = value('--fail-on-risk');
const asJson = flag('--json');
const die = (msg) => {
  console.error(`verify: ${msg}`);
  process.exit(2);
};
if (role && !ROLES.includes(role)) die(`unknown role "${role}". Use one of: ${ROLES.join(', ')}`);
if (failOn && !['HIGH', 'MEDIUM'].includes(failOn)) die('--fail-on-risk must be HIGH or MEDIUM');

const root = projectRoot();
const cfg = loadConfig(root);
const git = (...a) => spawnSync('git', a, { cwd: root, encoding: 'utf8' });
if (git('rev-parse', '--git-dir').status !== 0) die('not a git repository');

// ---- what changed ------------------------------------------------------------------------------------------------------
const clean = (p) => p.trim().replace(/^"|"$/g, '').replace(/\\/g, '/');
const changed = new Set();
for (const line of git('status', '--porcelain', '-uall').stdout.split('\n').filter(Boolean)) {
  const p = line.slice(3);
  changed.add(clean(p.includes(' -> ') ? p.split(' -> ')[1] : p));
}
if (base) {
  let r = git('diff', '--name-only', `${base}...HEAD`);
  if (r.status !== 0) r = git('diff', '--name-only', base, 'HEAD'); // no merge base available (shallow clone)
  if (r.status !== 0) die(`cannot compare with "${base}": ${r.stderr.trim().split('\n')[0]}`);
  for (const p of r.stdout.split('\n').filter(Boolean)) changed.add(clean(p));
}
const files = [...changed].sort();

// ---- rules -------------------------------------------------------------------------------------------------------------
const violations = [];
const warnings = [];
const add = (list, file, msg) => list.push({ file, msg });
const isTest = (f) => compile(cfg.tests.patterns).some((r) => r.re.test(f));
const WORKFLOW = [
  /^\.claude\/(ship\/|agents\/ship-|commands\/ship[\w-]*\.md$|skills\/ship-|settings\.json$)/,
  /^\.github\/(prompts\/ship[\w-]*\.prompt\.md$|agents\/ship-|workflows\/agent-ship-verify\.yml$)/,
  /^\.cursor\/(rules\/agent-ship\.mdc$|commands\/ship[\w-]*\.md$)/,
  /^\.gemini\/commands\/ship[\w-]*\.toml$/,
  /^\.agents\/skills\/ship[\w-]*\//,
];
const MANIFESTS = /(^|\/)(package\.json|pyproject\.toml|go\.mod|Cargo\.toml|Gemfile|composer\.json|requirements[\w.-]*\.txt)$/;

for (const f of files) {
  const name = path.posix.basename(f);
  if (/^\.env(\..+)?$/.test(name) && !/\.(example|sample|template)$/.test(name)) add(violations, f, 'secrets file changed (.env files must never be edited or committed)');
  if (WORKFLOW.some((re) => re.test(f))) add(role && !flag('--allow-workflow-changes') ? violations : warnings, f, 'agent-ship workflow file changed (installed by `agent-ship init`/`update`; agents must not edit it)');
}
const tracked = git('ls-files', 'work/').stdout.split('\n').filter(Boolean);
for (const f of tracked) add(violations, f, 'handoff file is tracked by git (work/ must stay ignored)');
const manifestTouched = files.some((f) => MANIFESTS.test(f));
for (const f of files.filter((x) => cfg.protectedFiles.includes(x))) {
  if (!manifestTouched) add(violations, f, 'lockfile changed without a dependency manifest change (do not hand-edit lockfiles)');
}
if (role === 'tester') {
  for (const f of files) if (!isTest(f)) add(violations, f, 'the tester may change only test files (report failures; never fix source code)');
}
if (role) {
  const td = String(cfg.tickets?.dir || 'docs/ship').replace(/^\.?\//, '').replace(/\/$/, '');
  for (const f of files) if (f === td || f.startsWith(`${td}/`)) add(violations, f, 'ticket files change only through tickets.mjs, run by the coordinator');
}
if (role === 'tech-lead' || role === 'senior-dev' || role === 'planner') {
  for (const f of files) add(violations, f, `the ${role} changes no tracked files (it writes only its work/ file)`);
}

// ---- risk of the actual change -----------------------------------------------------------------------------------------------
const reasons = [];
for (const f of files) for (const r of sensitiveRules(cfg)) if (r.re.test(f)) reasons.push(`${f}: ${r.reason}`);
const sourceCount = files.filter((f) => !/\.(md|mdx|txt|rst)$/i.test(f)).length;
const risk = reasons.length ? 'HIGH' : sourceCount > cfg.risk.maxSmallFiles ? 'MEDIUM' : 'LOW';
const riskHit = failOn === 'HIGH' ? risk === 'HIGH' : failOn === 'MEDIUM' ? risk !== 'LOW' : false;

const ok = violations.length === 0;
if (asJson) {
  console.log(JSON.stringify({ ok, role: role || null, base: base || null, changed: files, violations, warnings, risk, reasons }, null, 2));
} else {
  console.log(`agent-ship verify${role ? ` (role: ${role})` : ''}: ${files.length} changed file${files.length === 1 ? '' : 's'}`);
  for (const v of violations) console.log(`✗ ${v.file}: ${v.msg}`);
  for (const w of warnings) console.log(`⚠ ${w.file}: ${w.msg}`);
  if (ok) console.log('✓ no rule violations');
  console.log(`risk of this change: ${risk}${reasons.length ? `\n  ${reasons.slice(0, 8).join('\n  ')}` : ''}`);
  if (risk === 'HIGH') console.log('  a human should review these paths before merging');
}
process.exit(!ok ? 1 : riskHit ? 3 : 0);
