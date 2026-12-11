#!/usr/bin/env node
// Deterministic second opinion on the tech-lead's triage, so a cheap triage pass cannot under-call risk.
//   node .claude/ship/risk-check.mjs [work/plan.md]
// Reads the "Files:" lines of the plan and prints one JSON line:
//   {"plan_lane","risk","force_full","suggest_split","senior_model","tickets","files","reasons"}
// `tickets` rates each ticket separately (risk, senior_model), because only a sensitive ticket needs the strong reviewer.
// SPLIT: the tech lead found several independent goals (or too many files for one ticket): suggest_split is true and the
// coordinator must stop and slice the work into tickets (/ship-plan) instead of building it as one task.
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
const planLane = (plan.match(/^\s*Lane:\s*(SMALL|FULL|SPLIT)/im) || [])[1]?.toUpperCase() || 'UNKNOWN';

const pathsIn = (lines) => lines
  .filter((l) => /^\s*Files:/i.test(l))
  .flatMap((l) => l.replace(/^\s*Files:/i, '').split(/[\s,;]+/))
  .map((t) => t.replace(/[`'"()[\]]/g, '').replace(/[.:]+$/, '').replace(/\\/g, '/').replace(/^\.\//, ''))
  .filter((t) => t && (/[./]/.test(t) || /^[A-Z][A-Za-z]*file$/.test(t))); // paths, plus extensionless Dockerfile/Makefile/...
const planLines = plan.split('\n');
const files = [...new Set(pathsIn(planLines))];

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
// More files than one ticket should carry, or the planner asked for a split: stop and slice the work first.
const suggest_split = planLane === 'SPLIT' || sourceFiles.length > cfg.risk.maxFiles;
if (planLane !== 'SPLIT' && sourceFiles.length > cfg.risk.maxFiles) reasons.push(`${sourceFiles.length} files listed (one ticket should stay under ${cfg.risk.maxFiles}): consider /ship-plan to slice it`);

// Each ticket is rated on its own, so only a sensitive ticket pays for the strong-model review (one auth ticket must not
// drag its harmless neighbours onto the expensive reviewer).
const blocks = [];
for (const line of planLines) {
  const h = line.match(/^\s*(T\d+):/);
  if (h) blocks.push({ id: h[1], lines: [] });
  else if (blocks.length) blocks.at(-1).lines.push(line);
}
const tickets = blocks.map((b) => {
  const f = [...new Set(pathsIn(b.lines))];
  const why = f.flatMap((p) => rules.filter((r) => r.re.test(p)).map((r) => r.reason));
  return { id: b.id, files: f, risk: why.length ? 'HIGH' : 'LOW', reasons: [...new Set(why)], senior_model: why.length ? 'opus' : 'sonnet' };
});

console.log(JSON.stringify({ plan_lane: planLane, risk, force_full, suggest_split, senior_model: risk === 'HIGH' ? 'opus' : 'sonnet', tickets, files, reasons }));
