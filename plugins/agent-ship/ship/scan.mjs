#!/usr/bin/env node
// Looks at the repository (no AI, no network) and suggests agent-ship configuration:
// which existing paths already count as sensitive, which very large files deserve a triage rule, which docs to read first.
//   node .claude/ship/scan.mjs [--json]
import { existsSync, readFileSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { loadConfig, sensitiveRules, projectRoot } from './lib/config.mjs';

const root = projectRoot();
const cfg = loadConfig(root);
const asJson = process.argv.includes('--json');
const ls = spawnSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' });
if (ls.status !== 0) {
  console.error('scan: not a git repository');
  process.exit(2);
}
const files = ls.stdout.split('\n').filter(Boolean).slice(0, 20000);

// languages and frameworks
const ext = {};
for (const f of files) {
  const e = path.extname(f).toLowerCase();
  if (e) ext[e] = (ext[e] || 0) + 1;
}
const LANG = { '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript', '.mjs': 'JavaScript', '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.rb': 'Ruby', '.php': 'PHP', '.cs': 'C#', '.swift': 'Swift' };
const languages = {};
for (const [e, n] of Object.entries(ext)) if (LANG[e]) languages[LANG[e]] = (languages[LANG[e]] || 0) + n;
const deps = new Set();
for (const f of files.filter((x) => /(^|\/)package\.json$/.test(x)).slice(0, 30)) {
  try {
    const j = JSON.parse(readFileSync(path.join(root, f), 'utf8'));
    for (const d of Object.keys({ ...j.dependencies, ...j.devDependencies })) deps.add(d);
  } catch {
    /* ignore unreadable package.json */
  }
}
const KNOWN = ['next', 'react', 'vue', 'svelte', 'express', 'fastify', '@nestjs/core', 'prisma', '@prisma/client', 'drizzle-orm', 'typeorm', 'sequelize', 'mongoose', 'jest', 'vitest', 'mocha', 'playwright', '@playwright/test', 'cypress', 'turbo', 'nx', 'better-auth', 'next-auth', 'passport', 'stripe'];
const frameworks = KNOWN.filter((k) => deps.has(k));

// paths that are already treated as sensitive
const rules = sensitiveRules(cfg);
const sensitive = {};
for (const f of files) for (const r of rules) if (r.re.test(f)) (sensitive[r.reason] ||= []).push(f);

// very large source files (high blast radius when touched)
const SOURCE = /\.(ts|tsx|js|jsx|mjs|py|go|rs|java|kt|rb|php|cs|swift)$/;
const SKIP = /(^|\/)(node_modules|dist|build|\.next|vendor|migrations|generated|__snapshots__)\/|\.(min|spec|test)\.|\.d\.ts$|lock/i;
const big = [];
for (const f of files) {
  if (!SOURCE.test(f) || SKIP.test(f)) continue;
  try {
    const p = path.join(root, f);
    if (statSync(p).size > 2_000_000) continue;
    const n = readFileSync(p, 'utf8').split('\n').length;
    if (n >= 500) big.push({ file: f, lines: n });
  } catch {
    /* ignore unreadable file */
  }
}
big.sort((a, b) => b.lines - a.lines);
const bigTop = big.slice(0, 8);

const docsFirst = ['CLAUDE.md', 'AGENTS.md', 'README.md', 'CONTRIBUTING.md'].filter((f) => existsSync(path.join(root, f)));
const changelog = ['CHANGELOG.md', 'docs/CHANGELOG.md', 'HISTORY.md', 'docs/ai/recent-changes.md'].find((f) => existsSync(path.join(root, f))) || null;
const ci = existsSync(path.join(root, '.github/workflows')) ? 'GitHub Actions' : existsSync(path.join(root, '.gitlab-ci.yml')) ? 'GitLab CI' : existsSync(path.join(root, '.circleci')) ? 'CircleCI' : null;

const suggest = { instructionFiles: docsFirst, changelog };
if (bigTop.length) suggest.triage = { notes: bigTop.slice(0, 5).map((b) => `Touching \`${b.file}\` (${b.lines} lines, high blast radius) is FULL unless the edit is a clearly isolated one-liner.`) };
const checks = Object.entries(cfg.checks).filter(([, v]) => v).map(([k]) => k);

const result = { project: cfg.project, files: files.length, languages, frameworks, ci, checks, workspaces: cfg.workspaces.map((w) => w.path), sensitiveAlreadyCovered: Object.fromEntries(Object.entries(sensitive).map(([k, v]) => [k, { count: v.length, examples: v.slice(0, 3) }])), largeFiles: bigTop, suggestedConfig: suggest };
if (asJson) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const L = [`agent-ship scan: ${cfg.project || path.basename(root)} (${files.length} tracked files)`];
  L.push(`  languages: ${Object.entries(languages).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none detected'}`);
  L.push(`  frameworks: ${frameworks.join(', ') || 'none detected'}   CI: ${ci || 'none'}   checks: ${checks.join(', ') || 'none (add them to .claude/ship.config.json)'}`);
  L.push('', '  Already treated as sensitive (forces the FULL lane, HIGH risk):');
  if (!Object.keys(sensitive).length) L.push('    nothing matched. If you have auth, billing or schema code under unusual names, add risk.extraSensitive patterns.');
  for (const [reason, list] of Object.entries(sensitive)) L.push(`    ${reason}: ${list.length} file${list.length === 1 ? '' : 's'}, e.g. ${list.slice(0, 2).join(', ')}`);
  L.push('', '  Very large source files (worth a triage rule):');
  if (!bigTop.length) L.push('    none over 500 lines.');
  for (const b of bigTop) L.push(`    ${b.lines} lines  ${b.file}`);
  L.push('', '  Suggested additions to .claude/ship.config.json (review before pasting):', ...JSON.stringify(suggest, null, 2).split('\n').map((l) => `    ${l}`));
  console.log(L.join('\n'));
}
