// Adapters: put the workflow where each AI tool looks for it, in that tool's native format.
//
// The workflow itself is tool independent: role prompts + a single-agent /ship procedure (templates/portable/),
// the helper scripts in .claude/ship/ (risk-check, run-quiet, status, board, verify) and the shared rules block.
// Each adapter below only adds thin native entry points that point at those.
//
// Format status (see docs/TOOLS.md): the file locations and fields below were taken from vendor documentation as
// reported by search and secondary sources; the vendors' own pages could not be read when this was written, and none
// of these entry points has been run inside the real tool. Claude Code is the only fully verified target.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const TOOL_IDS = ['claude', 'copilot', 'cursor', 'gemini', 'codex', 'generic'];
export const ROLE_NAMES = ['planner', 'tech-lead', 'developer', 'senior-dev', 'tester'];
const ROLE_DESC = {
  planner: 'Slices a big request into numbered requirements and small ordered tickets. Writes work/initiative-plan.md only. Part of the agent-ship workflow.',
  'tech-lead': 'Triage and plan a task (SMALL or FULL lane). Writes work/plan.md only. Part of the agent-ship workflow.',
  developer: 'Implements one ticket from work/plan.md with tests. Part of the agent-ship workflow.',
  'senior-dev': 'Read-only review of the diff against the plan. Writes work/review.md only. Part of the agent-ship workflow.',
  tester: 'Independently verifies finished work against the acceptance criteria. Part of the agent-ship workflow.',
};
// The commands every tool gets. `template` is the portable procedure under templates/portable/.
export const COMMANDS = [
  { id: 'ship', template: 'ship.md', desc: 'Run the agent-ship workflow on a task or a ticket: triage, plan, build, review and test, with a status board' },
  { id: 'ship-plan', template: 'ship-plan.md', desc: 'Slice a big request into small, ordered, traceable tickets stored in the repository' },
  { id: 'ship-retro', template: 'ship-retro.md', desc: 'Review a finished initiative from the evidence it left behind and turn the lessons into rules' },
];
const ROLES_DIR = '.claude/ship/portable/roles';
const SAME_TASK = 'the task the user gave with this command (the text after the command name, or the rest of their message)';

export function normalizeTools(list) {
  const raw = (Array.isArray(list) ? list : String(list || '').split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const tools = raw.includes('all') ? [...TOOL_IDS] : raw.length ? raw : ['claude'];
  const unknown = tools.filter((t) => !TOOL_IDS.includes(t));
  if (unknown.length) throw new Error(`unknown tool(s): ${unknown.join(', ')}. Use: ${TOOL_IDS.join(', ')}, all`);
  return [...new Set(tools)];
}

const q = (v) => JSON.stringify(v); // JSON strings are valid YAML double-quoted scalars and TOML basic strings
const stripFrontmatter = (t) => t.replace(/^---\n[\s\S]*?\n---\n/, '');

// ctx: { PKG_ROOT, render, vars } supplied by the installer (avoids a circular import)
export function adapterPlan(ctx, tools, opts = {}) {
  const { PKG_ROOT, render, vars } = ctx;
  const files = new Map(); // repo-relative path -> content (files agent-ship owns)
  const blocks = []; // { file, header, body } managed blocks inside files that may also hold the user's own text
  const t = (...p) => readFileSync(path.join(PKG_ROOT, 'templates', ...p), 'utf8');
  const rules = t('agents-block.md');
  const others = tools.filter((x) => x !== 'claude');

  const triageRules = render(stripFrontmatter(t('skills', 'ship-triage', 'SKILL.md')), vars);
  // The planner's portable prompt is generated from the Claude Code agent, so the two cannot drift apart.
  const plannerRole = () =>
    render(stripFrontmatter(t('agents', 'ship-planner.md')), vars)
      .replace('(a hook enforces this)', '(`verify --role planner` checks it)')
      .replace('the coordinator (the `/ship-plan` command)', 'the coordinator (the ship-plan procedure)');
  const roleText = (role) => (role === 'planner' ? plannerRole() : render(t('portable', 'roles', `${role}.md`), { ...vars, TRIAGE_RULES: triageRules }));
  const procedure = (cmd, task, extra = '') => extra + render(t('portable', cmd.template), { ...vars, TASK: task, ROLES: ROLES_DIR });

  if (others.length) {
    for (const r of ROLE_NAMES) files.set(`${ROLES_DIR}/${r}.md`, roleText(r));
    for (const c of COMMANDS) files.set(`.claude/ship/portable/${c.template}`, procedure(c, SAME_TASK));
  }
  if (tools.includes('copilot')) {
    for (const c of COMMANDS) files.set(`.github/prompts/${c.id}.prompt.md`, `---\ndescription: ${q(c.desc)}\n---\n${procedure(c, SAME_TASK, '(Run this in agent mode, so you can edit files and run commands.)\n\n')}`);
    for (const r of ROLE_NAMES) files.set(`.github/agents/ship-${r}.agent.md`, `---\nname: ${q(`ship-${r}`)}\ndescription: ${q(ROLE_DESC[r])}\n---\n${roleText(r)}`);
    blocks.push({ file: '.github/copilot-instructions.md', header: '# Copilot instructions\n', body: rules });
  }
  if (tools.includes('cursor')) {
    files.set('.cursor/rules/agent-ship.mdc', `---\ndescription: ${q('Rules for AI agents working in this repository (agent-ship)')}\nalwaysApply: true\n---\n${rules.trim()}\n`);
    for (const c of COMMANDS) files.set(`.cursor/commands/${c.id}.md`, procedure(c, SAME_TASK)); // Cursor commands are plain Markdown: no frontmatter
  }
  if (tools.includes('gemini')) {
    for (const c of COMMANDS) files.set(`.gemini/commands/${c.id}.toml`, `description = ${q(c.desc)}\nprompt = \'\'\'\n${procedure(c, '{{args}}')}\'\'\'\n`);
    blocks.push({ file: 'GEMINI.md', header: '# GEMINI.md\n', body: rules });
  }
  if (tools.includes('codex')) {
    for (const c of COMMANDS) files.set(`.agents/skills/${c.id}/SKILL.md`, `---\nname: ${q(c.id)}\ndescription: ${q(`${c.desc}. Use when the user asks to run ${c.id}.`)}\n---\n${procedure(c, SAME_TASK)}`);
  }
  if (opts.ci === 'github') files.set('.github/workflows/agent-ship-verify.yml', t('ci-github.yml'));
  return { files, blocks };
}

// Files that hold a managed block but are not owned by agent-ship (so removing the block must not delete the user's text).
export const BLOCK_FILES = { copilot: ['.github/copilot-instructions.md', '# Copilot instructions'], gemini: ['GEMINI.md', '# GEMINI.md'] };
