#!/usr/bin/env node
// Deterministic second opinion on the tech-lead's triage, so a cheap triage pass cannot under-call risk.
//   node .claude/ship/risk-check.mjs [work/plan.md]
// Reads the "Files:" lines of the plan and prints one JSON line:
//   {"plan_lane","risk","force_full","senior_model","files","reasons"}
// risk: HIGH = a listed file matches a sensitive rule (auth, migrations, CI, dependencies, secrets, ...)
//       MEDIUM = FULL lane, more files than risk.maxSmallFiles, or no files listed   LOW = everything else
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, sensitiveRules, projectRoot } from './lib/config.mjs';

const root = projectRoot();
const cfg = loadConfig(root);
const planPath = path.resolve(root, process.argv[2] || 'work/plan.md');
if (!existsSync(planPath)) {
  console.log(JSON.stringify({ error: `no plan at ${planPath}` }));
  process.exit(0);
}
const plan = readFileSync(planPath, 'utf8');
const planLane = (plan.match(/^\s*Lane:\s*(SMALL|FULL)/im) || [])[1]?.toUpperCase() || 'UNKNOWN';

const files = [
  ...new Set(
    plan
      .split('\n')
      .filter((l) => /^\s*Files:/i.test(l))
      .flatMap((l) => l.replace(/^\s*Files:/i, '').split(/[\s,;]+/))
      .map((t) => t.replace(/[`'"()[\]]/g, '').replace(/[.:]+$/, '').replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter((t) => t && (/[./]/.test(t) || /^[A-Z][A-Za-z]*file$/.test(t))), // paths, plus extensionless Dockerfile/Makefile/...
  ),
];

const reasons = [];
const rules = sensitiveRules(cfg);
for (const f of files) for (const r of rules) if (r.re.test(f)) reasons.push(`${f}: ${r.reason}`);
const sensitive = reasons.length > 0;

const isDoc = (f) => /\.(md|mdx|txt|rst)$/i.test(f);
const sourceFiles = files.filter((f) => !isDoc(f));
const max = cfg.risk.maxSmallFiles;
if (!files.length) reasons.push('no "Files:" line found in the plan, so the change cannot be sized');
else if (sourceFiles.length > max) reasons.push(`${sourceFiles.length} files listed (SMALL allows ${max})`);

const risk = sensitive ? 'HIGH' : planLane === 'FULL' || reasons.length ? 'MEDIUM' : 'LOW';
const force_full = planLane === 'SMALL' && (sensitive || reasons.length > 0);

console.log(JSON.stringify({ plan_lane: planLane, risk, force_full, senior_model: risk === 'HIGH' ? 'opus' : 'sonnet', files, reasons }));
