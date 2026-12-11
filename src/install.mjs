// Installer logic for agent-ship: init/update, uninstall, doctor, and the file plan shared with the plugin build.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_FILE, detect, loadConfig } from '../runtime/lib/config.mjs';
import { BLOCK_FILES, adapterPlan, normalizeTools } from './adapters.mjs';

export const PKG_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = JSON.parse(readFileSync(path.join(PKG_ROOT, 'package.json'), 'utf8')).version;

const BLOCK_START = '<!-- agent-ship:start -->';
const BLOCK_END = '<!-- agent-ship:end -->';
const IMPORT_START = '<!-- agent-ship:import -->';
const IMPORT_END = '<!-- /agent-ship:import -->';
const MANIFEST = '.claude/ship/manifest.json';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const readText = (p) => readFileSync(p, 'utf8');
const writeFile = (p, data) => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, data);
};
const walk = (dir, base = dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name)).split(path.sep).join('/')]));

// ---- the file plan: what gets installed, relative to the .claude/ directory (or the plugin root) ----------
export function templateVars(root, cfg, mode) {
  // Deterministic on purpose: the same config must always render the same files, or `doctor` would report drift.
  const names = cfg.instructionFiles.map((f) => `\`${f}\``);
  return {
    PROJECT: cfg.project || path.basename(root),
    SHIP: mode === 'plugin' ? '${CLAUDE_PLUGIN_ROOT}/ship' : '.claude/ship',
    INSTRUCTIONS: `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || '`README.md`'} (whichever exist)`,
    TRIAGE_NOTES: cfg.triage.notes.length ? `\n## Project-specific rules\n${cfg.triage.notes.map((n) => `- ${n}`).join('\n')}\n` : '',
    REVIEW_NOTES: cfg.review.notes.map((n) => `\n   - ${n}`).join(''),
    TICKETS_DIR: (cfg.tickets && cfg.tickets.dir) || 'docs/ship',
    CHANGELOG: cfg.changelog ? ` If the plan's "Docs to update" lists the changelog, add a dated row to \`${cfg.changelog}\` (read only its first 20 lines and insert the row at the top; never read the whole file). Do not add a row the plan did not ask for.` : '',
    CHANGELOG_PLAN: cfg.changelog ? `\n   The project keeps a changelog (\`${cfg.changelog}\`): list it under "Docs to update" for any change beyond a comment, rename or formatting tweak, and leave it out otherwise.` : '',
  };
}
const render = (text, vars) => text.replace(/\{\{(\w+)\}\}/g, (m, k) => (k in vars ? vars[k] : m));

export function plan(root, cfg, mode = 'project') {
  const vars = templateVars(root, cfg, mode);
  const files = new Map();
  for (const sub of ['agents', 'commands']) {
    const dir = path.join(PKG_ROOT, 'templates', sub);
    for (const f of walk(dir)) {
      let text = render(readText(path.join(dir, f)), vars);
      // Plugin skills are namespaced by the plugin name.
      if (mode === 'plugin' && sub === 'agents') text = text.replace(/^(\s+- )ship-triage$/m, '$1agent-ship:ship-triage');
      files.set(`${sub}/${f}`, text);
    }
  }
  const skills = path.join(PKG_ROOT, 'templates', 'skills');
  for (const f of walk(skills)) files.set(`skills/${f}`, render(readText(path.join(skills, f)), vars));
  const rt = path.join(PKG_ROOT, 'runtime');
  for (const f of walk(rt)) files.set(`ship/${f}`, readFileSync(path.join(rt, f)));
  return files;
}

export function hooksFor(mode) {
  const base = mode === 'plugin' ? '${CLAUDE_PLUGIN_ROOT}/ship' : '${CLAUDE_PROJECT_DIR}/.claude/ship';
  const dev = mode === 'plugin' ? 'agent-ship:ship-developer' : 'ship-developer';
  const cmd = (f) => `node "${base}/hooks/${f}"`;
  return {
    PreToolUse: [
      { matcher: 'Bash', hooks: [{ type: 'command', command: cmd('guard-bash.mjs') }] },
      { matcher: 'Edit|Write', hooks: [{ type: 'command', command: cmd('guard-files.mjs') }] },
    ],
    SubagentStop: [{ matcher: dev, hooks: [{ type: 'command', command: cmd('verify-developer.mjs'), timeout: 300 }] }],
  };
}

const isOurs = (entry) => (entry.hooks || []).some((h) => String(h.command || '').includes('/ship/hooks/'));

function mergeSettings(root) {
  const p = path.join(root, '.claude', 'settings.json');
  const s = existsSync(p) ? JSON.parse(readText(p)) : {};
  s.hooks = s.hooks || {};
  for (const [event, entries] of Object.entries(hooksFor('project'))) {
    s.hooks[event] = [...(s.hooks[event] || []).filter((e) => !isOurs(e)), ...entries];
  }
  writeFile(p, JSON.stringify(s, null, 2) + '\n');
}

function stripSettings(root) {
  const p = path.join(root, '.claude', 'settings.json');
  if (!existsSync(p)) return;
  const s = JSON.parse(readText(p));
  for (const event of Object.keys(s.hooks || {})) {
    s.hooks[event] = s.hooks[event].filter((e) => !isOurs(e));
    if (!s.hooks[event].length) delete s.hooks[event];
  }
  if (s.hooks && !Object.keys(s.hooks).length) delete s.hooks;
  if (Object.keys(s).length) writeFile(p, JSON.stringify(s, null, 2) + '\n');
  else rmSync(p);
}

const upsertBlock = (text, start, end, body) => {
  const block = `${start}\n${body.trim()}\n${end}`;
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i !== -1 && j > i) return text.slice(0, i) + block + text.slice(j + end.length);
  return `${text.replace(/\s*$/, '')}\n\n${block}\n`;
};
const removeBlock = (text, start, end) => {
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i === -1 || j < i) return text;
  return `${text.slice(0, i).replace(/\s*$/, '')}\n${text.slice(j + end.length).replace(/^\s*/, '\n')}`.replace(/^\n+/, '').replace(/\n{3,}/g, '\n\n');
};

function loadManifest(root) {
  const p = path.join(root, MANIFEST);
  return existsSync(p) ? JSON.parse(readText(p)) : { version: null, files: {} };
}

// ---- every file agent-ship owns for this config (Claude Code files, the shared runtime, and tool adapters) ------
export function ownedFiles(root, cfg, tools = normalizeTools(cfg.tools)) {
  const owned = new Map(); // repo-relative path -> content
  for (const [rel, content] of plan(root, cfg, 'project')) {
    if (tools.includes('claude') || rel.startsWith('ship/')) owned.set(`.claude/${rel}`, content); // the runtime is shared by every tool
  }
  const ad = adapterPlan({ PKG_ROOT, render, vars: templateVars(root, cfg, 'project') }, tools, { ci: cfg.ci });
  for (const [p, c] of ad.files) owned.set(p, c);
  return { owned, blocks: ad.blocks };
}

function pruneUp(root, rel) {
  let d = path.dirname(path.join(root, rel));
  while (d.startsWith(root) && d !== root && existsSync(d) && !readdirSync(d).length) {
    rmdirSync(d);
    d = path.dirname(d);
  }
}

// Removes our block from a file we do not own; deletes the file only if nothing else is left in it.
function stripBlockFile(root, rel, header) {
  const p = path.join(root, rel);
  if (!existsSync(p)) return false;
  const t = readText(p);
  const out = removeBlock(t, BLOCK_START, BLOCK_END);
  if (out === t) return false;
  if (!out.trim() || out.trim() === header.trim()) {
    rmSync(p);
    pruneUp(root, rel); // do not leave an empty .github/ behind
  } else writeFile(p, out);
  return true;
}

// ---- init / update ---------------------------------------------------------------------------------------------
export function init(root, opts = {}) {
  const report = { created: [], updated: [], unchanged: [], conflicts: [], removed: [], notes: [] };
  const cfgPath = path.join(root, CONFIG_FILE);
  const detected = detect(root);
  if (!existsSync(cfgPath)) {
    writeFile(
      cfgPath,
      JSON.stringify({ version: 1, project: detected.project, instructionFiles: ['AGENTS.md', 'CLAUDE.md'], changelog: null, workspaces: detected.workspaces, checks: detected.checks }, null, 2) + '\n',
    );
    report.created.push(CONFIG_FILE);
  }
  if (opts.tools || opts.ci) { // remember the choice in the project config, so `update` keeps it
    const c = JSON.parse(readText(cfgPath));
    if (opts.tools) c.tools = normalizeTools(opts.tools);
    if (opts.ci) c.ci = opts.ci === 'none' ? null : opts.ci;
    writeFile(cfgPath, JSON.stringify(c, null, 2) + '\n');
  }
  const cfg = loadConfig(root);
  const tools = normalizeTools(cfg.tools);
  const manifest = loadManifest(root);
  const next = {};
  const { owned, blocks } = ownedFiles(root, cfg, tools);

  for (const [rp, content] of owned) {
    const target = path.join(root, rp);
    const hash = sha(content);
    next[rp] = hash;
    if (!existsSync(target)) {
      writeFile(target, content);
      report.created.push(rp);
      continue;
    }
    const current = sha(readFileSync(target));
    if (current === hash) report.unchanged.push(rp);
    else if (opts.force || manifest.files[rp] === current) {
      writeFile(target, content);
      report.updated.push(rp);
    } else {
      report.conflicts.push(rp);
      next[rp] = manifest.files[rp] ?? current; // keep tracking what is on disk
    }
  }
  // Files from an earlier install that this configuration no longer wants (for example a tool was deselected).
  for (const [rp, hash] of Object.entries(manifest.files)) {
    if (owned.has(rp) || !existsSync(path.join(root, rp))) continue;
    if (sha(readFileSync(path.join(root, rp))) === hash) {
      rmSync(path.join(root, rp));
      pruneUp(root, rp);
      report.removed.push(rp);
    } else {
      report.conflicts.push(`${rp} (no longer managed; kept because you edited it)`);
      next[rp] = hash;
    }
  }
  writeFile(path.join(root, MANIFEST), JSON.stringify({ version: VERSION, files: next }, null, 2) + '\n');
  if (tools.includes('claude')) mergeSettings(root);
  else stripSettings(root);

  // Managed blocks in shared files (copilot-instructions.md, GEMINI.md): added for selected tools, removed otherwise.
  for (const b of blocks) {
    const p = path.join(root, b.file);
    const had = existsSync(p);
    writeFile(p, upsertBlock(had ? readText(p) : b.header, BLOCK_START, BLOCK_END, b.body));
    report.notes.push(`${had ? 'updated' : 'created'} ${b.file} (managed block between agent-ship markers)`);
  }
  for (const [tool, [file, header]] of Object.entries(BLOCK_FILES)) {
    if (!tools.includes(tool) && stripBlockFile(root, file, header)) report.notes.push(`removed the agent-ship block from ${file}`);
  }

  // .gitignore: keep handoff files out of git
  const gi = path.join(root, '.gitignore');
  const giText = existsSync(gi) ? readText(gi) : '';
  const wantIgnore = [['work/', /^\/?work\/?\s*$/m], ['.claude/ship.config.local.json', /ship\.config\.local\.json/]].filter(([, re]) => !re.test(giText));
  if (wantIgnore.length) {
    writeFile(gi, `${giText.replace(/\s*$/, '')}${giText ? '\n\n' : ''}# agent-ship: handoff files and personal config\n${wantIgnore.map(([l]) => l).join('\n')}\n`);
    report.notes.push(`added ${wantIgnore.map(([l]) => `\`${l}\``).join(' and ')} to .gitignore`);
  }

  if (opts.agentsMd !== false) {
    const ap = path.join(root, 'AGENTS.md');
    const body = readText(path.join(PKG_ROOT, 'templates', 'agents-block.md'));
    const had = existsSync(ap);
    writeFile(ap, upsertBlock(had ? readText(ap) : '# AGENTS.md\n', BLOCK_START, BLOCK_END, body));
    report.notes.push(`${had ? 'updated' : 'created'} AGENTS.md (managed block between agent-ship markers)`);
    const cp = path.join(root, 'CLAUDE.md');
    if (opts.claudeMd !== false && existsSync(cp) && !/(^|\s)@AGENTS\.md\b/.test(readText(cp))) {
      writeFile(cp, upsertBlock(readText(cp), IMPORT_START, IMPORT_END, '@AGENTS.md'));
      report.notes.push('added `@AGENTS.md` import to CLAUDE.md (Claude Code reads AGENTS.md only when there is no CLAUDE.md)');
    }
  }
  report.cfg = cfg;
  report.tools = tools;
  return report;
}

// ---- uninstall ------------------------------------------------------------------------------------------------------
export function uninstall(root) {
  const report = { removed: [], kept: [], notes: [] };
  const manifest = loadManifest(root);
  for (const [rp, hash] of Object.entries(manifest.files)) {
    const target = path.join(root, rp);
    if (!existsSync(target)) continue;
    if (sha(readFileSync(target)) === hash) {
      rmSync(target);
      pruneUp(root, rp);
      report.removed.push(rp);
    } else report.kept.push(`${rp} (modified by you)`);
  }
  if (existsSync(path.join(root, MANIFEST))) {
    rmSync(path.join(root, MANIFEST));
    pruneUp(root, MANIFEST);
  }
  stripSettings(root);
  for (const f of ['AGENTS.md', 'CLAUDE.md']) {
    const p = path.join(root, f);
    if (!existsSync(p)) continue;
    const t = readText(p);
    const out = removeBlock(removeBlock(t, BLOCK_START, BLOCK_END), IMPORT_START, IMPORT_END);
    if (out !== t) {
      writeFile(p, out);
      report.notes.push(`removed the agent-ship block from ${f}`);
    }
  }
  for (const [file, header] of Object.values(BLOCK_FILES)) {
    if (stripBlockFile(root, file, header)) report.notes.push(`removed the agent-ship block from ${file}`);
  }
  report.notes.push('left .claude/ship.config.json and work/ in place (your data)');
  return report;
}

// ---- doctor -----------------------------------------------------------------------------------------------------------
export function doctor(root) {
  const out = [];
  const add = (level, name, detail = '') => out.push({ level, name, detail });
  const major = Number(process.versions.node.split('.')[0]);
  add(major >= 18 ? 'ok' : 'fail', 'Node.js 18 or newer', `found ${process.versions.node}`);
  add(existsSync(path.join(root, '.git')) ? 'ok' : 'warn', 'git repository', 'the /ship workflow creates branches and commits');
  const manifest = loadManifest(root);
  add(manifest.version ? 'ok' : 'fail', 'installed', manifest.version ? `agent-ship ${manifest.version} (this CLI is ${VERSION})` : 'run `agent-ship init`');
  if (!manifest.version) return out;
  const cfg = loadConfig(root);
  const tools = normalizeTools(cfg.tools);
  add('ok', 'tools', tools.join(', '));
  const configured = Object.entries(cfg.checks).filter(([, v]) => v).map(([k]) => k);
  add(existsSync(path.join(root, CONFIG_FILE)) ? 'ok' : 'warn', 'config file', CONFIG_FILE);
  add(configured.includes('test') ? 'ok' : 'warn', 'test check configured', configured.length ? `checks: ${configured.join(', ')}` : 'none found; edit checks in ' + CONFIG_FILE);
  add(configured.includes('typecheck') ? 'ok' : 'warn', 'typecheck check configured', 'the developer hook skips typechecking without it');
  const stale = [];
  const modified = [];
  const { owned } = ownedFiles(root, cfg, tools);
  for (const [rp, content] of owned) {
    const t = path.join(root, rp);
    if (!existsSync(t)) stale.push(rp);
    else if (sha(readFileSync(t)) !== sha(content)) modified.push(rp);
  }
  add(stale.length ? 'fail' : 'ok', 'all managed files present', stale.slice(0, 3).join(', '));
  add(modified.length ? 'warn' : 'ok', 'managed files match this version', modified.length ? `${modified.length} differ (edited, or run \`agent-ship update\`)` : '');
  if (tools.includes('claude')) {
    const sp = path.join(root, '.claude', 'settings.json');
    const hooksOk = existsSync(sp) && Object.values(JSON.parse(readText(sp)).hooks || {}).flat().some(isOurs);
    add(hooksOk ? 'ok' : 'fail', 'guard hooks registered', '.claude/settings.json');
  }
  for (const [tool, [file]] of Object.entries(BLOCK_FILES)) {
    if (!tools.includes(tool)) continue;
    const p = path.join(root, file);
    add(existsSync(p) && readText(p).includes(BLOCK_START) ? 'ok' : 'fail', `${file} has the shared rules`, tool);
  }
  if (tools.some((t) => t !== 'claude')) add('warn', 'non-Claude tools have no live guard hooks', 'run `agent-ship verify` after each step, as a git hook, or in CI (see docs/TOOLS.md)');
  add(existsSync(path.join(root, 'node_modules')) || !existsSync(path.join(root, 'package.json')) ? 'ok' : 'warn', 'dependencies installed', 'the typecheck hook is skipped until they are');
  const ap = path.join(root, 'AGENTS.md');
  add(existsSync(ap) && readText(ap).includes(BLOCK_START) ? 'ok' : 'warn', 'shared rules in AGENTS.md');
  const cp = path.join(root, 'CLAUDE.md');
  if (existsSync(cp)) add(/(^|\s)@AGENTS\.md\b/.test(readText(cp)) ? 'ok' : 'warn', 'CLAUDE.md imports AGENTS.md', 'otherwise Claude Code ignores the shared rules');
  return out;
}

export { cpSync };
