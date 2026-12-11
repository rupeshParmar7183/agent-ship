#!/usr/bin/env node
// PreToolUse hook for Edit|Write. Enforces which files each workflow role may change (exit 2 = block).
// The main session (coordinator) is only subject to the secrets rule.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, compile, agentRole, projectRoot } from '../lib/config.mjs';

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // never break the session on malformed input
}

const agent = agentRole(input.agent_type);
const filePath = String(input.tool_input?.file_path ?? '');
if (!filePath) process.exit(0);

const deny = (why) => {
  process.stderr.write(`Blocked by agent-ship guard-files: ${why}\n`);
  process.exit(2);
};

const root = path.resolve(input.cwd && !process.env.CLAUDE_PROJECT_DIR ? input.cwd : projectRoot());
const cfg = loadConfig(root);
const abs = path.resolve(filePath);
const rel = path.relative(root, abs).split(path.sep).join('/'); // forward slashes on every OS
const base = path.posix.basename(rel);

// Everyone: never touch secrets (templates like .env.example are fine).
if (/^\.env(\..+)?$/.test(base) && !/\.(example|sample|template)$/.test(base)) deny('.env files hold secrets and must not be edited by agents.');

if (!agent) process.exit(0); // coordinator/main session: no role restrictions

if (rel.startsWith('../') || path.isAbsolute(rel)) deny(`subagents may only edit files inside the project (got ${filePath}).`);
if (rel.startsWith('.git/') || cfg.protectedFiles.includes(rel)) deny(`${rel} must not be edited by hand.`);
if (rel.startsWith('.claude/')) deny('subagents may not change the agent workflow itself (.claude/).');
const ticketsDir = String(cfg.tickets?.dir || 'docs/ship').replace(/^\.?\//, '').replace(/\/$/, '');
if (rel === ticketsDir || rel.startsWith(`${ticketsDir}/`)) deny('ticket files change only through tickets.mjs, run by the coordinator (status and log stay trustworthy).');

const isTestFile = compile(cfg.tests.patterns).some((r) => r.re.test(rel));

switch (agent) {
  case 'tech-lead':
    if (rel !== 'work/plan.md') deny('the tech-lead may only write work/plan.md (it plans, it does not code).');
    break;
  case 'planner':
    if (rel !== 'work/initiative-plan.md') deny('the planner may only write work/initiative-plan.md; the coordinator imports it into tickets.');
    break;
  case 'senior-dev':
    if (rel !== 'work/review.md') deny('the reviewer may only write work/review.md (it reviews, it does not fix).');
    break;
  case 'tester':
    if (rel !== 'work/test-report.md' && !isTestFile) deny('the tester may only edit test files and work/test-report.md. Report failures; do not fix source code.');
    break;
  case 'developer':
    if (['work/plan.md', 'work/review.md', 'work/test-report.md'].includes(rel)) deny(`${rel} belongs to another role. Write your notes to work/dev-notes.md.`);
    break;
  default:
    break; // other subagents (Explore, etc.) fall under the common rules above
}

process.exit(0);
