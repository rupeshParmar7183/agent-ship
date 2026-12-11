// Ticket store: plain Markdown files in the repository, so big work survives sessions and tools.
//
//   <dir>/<initiative>/initiative.md          goal, constraints, numbered requirements, done-when, out of scope
//   <dir>/<initiative>/tickets/T-001-slug.md  one buildable slice: status, after, covers, acceptance criteria, log
//
// Rules taken from BMad Method's ticket tree, simplified:
//  - a ticket is one slice a person can verify end to end; the file is the spec AND the record (a ## Log)
//  - a build stops at "built"; only a human marks "done"
//  - a prerequisite is satisfied when it is in-review, built or done; a dropped prerequisite still blocks
//  - requirements have IDs; every requirement must be covered by a ticket (trace), and wording is linted (EARS style)
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { parse, stringify } from './frontmatter.mjs';
import { lintCriterion, lintRequirement } from './speclint.mjs';

export const STATUSES = ['draft', 'ready', 'in-progress', 'in-review', 'built', 'done', 'blocked', 'dropped'];
const CLOSED = new Set(['done', 'dropped']);
const SATISFIES = new Set(['in-review', 'built', 'done']);
const TRANSITIONS = {
  draft: ['ready', 'blocked', 'dropped'],
  ready: ['in-progress', 'draft', 'blocked', 'dropped'],
  'in-progress': ['in-review', 'built', 'blocked', 'ready', 'dropped'],
  'in-review': ['built', 'in-progress', 'blocked', 'dropped'],
  built: ['done', 'in-progress', 'in-review', 'dropped'],
  blocked: ['ready', 'in-progress', 'dropped'],
  done: [],
  dropped: [],
};
const ID_RE = /^T-\d{3,}$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const REQ_LINE = /^\s*(?:[-*]|\d+\.)\s*\**([A-Z]{2,5}-\d+)\**\s*[:—–-]\s*(.+?)\s*$/;
const today = () => new Date().toISOString().slice(0, 10);
export const slugify = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '') || 'ticket';

export const ticketsRoot = (root, cfg) => path.join(root, (cfg.tickets && cfg.tickets.dir) || 'docs/ship');
const read = (p) => readFileSync(p, 'utf8');
const write = (p, t) => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, t);
};
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');

// ---- reading -------------------------------------------------------------------------------------------------------------
function section(body, title) {
  const lines = body.split('\n');
  const start = lines.findIndex((l) => new RegExp(`^##\\s+${title}\\s*$`, 'i').test(l));
  if (start === -1) return null;
  const out = [];
  for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) out.push({ n: i + 1, text: lines[i] });
  return out;
}

export function readTicket(root, file) {
  const { data, body } = parse(read(file));
  const crit = (section(body, 'Acceptance criteria') || [])
    .map((l) => l.text.match(/^\s*(?:\d+[.)]|[-*])\s+(.+?)\s*$/))
    .filter(Boolean)
    .map((m, i) => ({ n: i + 1, text: m[1] }));
  const arr = (v) => (Array.isArray(v) ? v.map(String) : v ? [String(v)] : []);
  return {
    id: String(data.id || ''),
    title: String(data.title || ''),
    status: String(data.status || 'draft'),
    after: arr(data.after),
    covers: arr(data.covers),
    risk: data.risk ? String(data.risk) : '',
    hitl: data.hitl ? String(data.hitl) : '',
    baseline: data.baseline ? String(data.baseline) : '',
    blockedReason: data.blocked_reason ? String(data.blocked_reason) : '',
    file: rel(root, file),
    criteria: crit,
    data,
    body,
  };
}

export function readInitiative(root, cfg, slug) {
  const dir = path.join(ticketsRoot(root, cfg), slug);
  const file = path.join(dir, 'initiative.md');
  if (!existsSync(file)) return null;
  const { data, body } = parse(read(file));
  const reqs = [];
  for (const l of section(body, 'Requirements') || []) {
    const m = l.text.match(REQ_LINE);
    if (m) reqs.push({ id: m[1], text: m[2], line: l.n });
  }
  const tdir = path.join(dir, 'tickets');
  const tickets = existsSync(tdir)
    ? readdirSync(tdir).filter((f) => /^T-\d+.*\.md$/.test(f)).sort().map((f) => readTicket(root, path.join(tdir, f)))
    : [];
  return { slug, title: String(data.title || slug), status: String(data.status || 'in-progress'), dir, file: rel(root, file), requirements: reqs, tickets, body };
}

export function listInitiatives(root, cfg) {
  const base = ticketsRoot(root, cfg);
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true }).filter((e) => e.isDirectory() && existsSync(path.join(base, e.name, 'initiative.md'))).map((e) => e.name).sort();
}

// ---- analysis ------------------------------------------------------------------------------------------------------------
export function analyze(init) {
  const byId = new Map(init.tickets.map((t) => [t.id, t]));
  const problems = [];
  const reqIds = new Set(init.requirements.map((r) => r.id));
  for (const t of init.tickets) {
    if (!ID_RE.test(t.id)) problems.push({ ticket: t.id || t.file, kind: 'bad-id', msg: `id "${t.id}" must look like T-001` });
    if (!STATUSES.includes(t.status)) problems.push({ ticket: t.id, kind: 'bad-status', msg: `unknown status "${t.status}"` });
    for (const a of t.after) {
      if (a === t.id) problems.push({ ticket: t.id, kind: 'self-dependency', msg: 'a ticket cannot wait on itself' });
      else if (!byId.has(a)) problems.push({ ticket: t.id, kind: 'unknown-after', msg: `waits on ${a}, which does not exist` });
      else if (a > t.id) problems.push({ ticket: t.id, kind: 'order-conflict', msg: `waits on ${a}, which is later in build order` });
    }
    for (const c of t.covers) if (!reqIds.has(c)) problems.push({ ticket: t.id, kind: 'unknown-covers', msg: `covers ${c}, which is not a requirement of this initiative` });
  }
  // cycles
  const state = new Map();
  const visit = (id, stack) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      problems.push({ ticket: id, kind: 'cycle', msg: `dependency cycle: ${[...stack, id].slice(stack.indexOf(id)).join(' -> ')}` });
      return;
    }
    state.set(id, 1);
    for (const a of byId.get(id)?.after || []) if (byId.has(a) && a !== id) visit(a, [...stack, id]); // a self-dependency is reported on its own
    state.set(id, 2);
  };
  for (const id of byId.keys()) visit(id, []);

  const rows = init.tickets.map((t) => {
    const waiting = [];
    for (const a of t.after) {
      const p = byId.get(a);
      if (!p) continue;
      if (p.status === 'dropped') waiting.push(`${a} was dropped`);
      else if (!SATISFIES.has(p.status)) waiting.push(`${a} is ${p.status}`);
    }
    return { ...t, waiting };
  });
  return { rows, problems };
}

export function nextReport(init) {
  const { rows, problems } = analyze(init);
  const pick = (f) => rows.filter(f).map(brief);
  const open = (t) => !CLOSED.has(t.status);
  return {
    initiative: init.slug,
    in_progress: pick((t) => t.status === 'in-progress' || t.status === 'in-review'),
    awaiting_human: pick((t) => t.status === 'built'),
    ready: pick((t) => (t.status === 'ready' || t.status === 'draft') && !t.waiting.length),
    blocked: rows.filter((t) => open(t) && (t.status === 'blocked' || ((t.status === 'ready' || t.status === 'draft') && t.waiting.length))).map((t) => ({ ...brief(t), why: t.status === 'blocked' ? t.blockedReason || 'blocked' : t.waiting.join('; ') })),
    done: rows.filter((t) => t.status === 'done').length,
    dropped: rows.filter((t) => t.status === 'dropped').length,
    total: rows.length,
    problems,
  };
}
const brief = (t) => ({ id: t.id, title: t.title, status: t.status, covers: t.covers, after: t.after, risk: t.risk, hitl: t.hitl });

export function trace(init) {
  const live = init.tickets.filter((t) => t.status !== 'dropped');
  const covered = new Map(init.requirements.map((r) => [r.id, []]));
  const unknown = [];
  for (const t of live) for (const c of t.covers) (covered.has(c) ? covered.get(c).push(t.id) : unknown.push({ ticket: t.id, requirement: c }));
  return {
    initiative: init.slug,
    requirements: init.requirements.map((r) => ({ id: r.id, tickets: covered.get(r.id), done: covered.get(r.id).every((id) => init.tickets.find((t) => t.id === id).status === 'done') && covered.get(r.id).length > 0 })),
    uncovered: init.requirements.filter((r) => !covered.get(r.id).length).map((r) => r.id),
    unknown_covers: unknown,
    tickets_without_requirements: live.filter((t) => !t.covers.length && !t.hitl).map((t) => t.id),
  };
}

export function lint(init) {
  const findings = [];
  for (const r of init.requirements) for (const f of lintRequirement(r.id, r.text)) findings.push({ file: init.file, line: r.line, ...f });
  for (const t of init.tickets) {
    if (t.status === 'dropped') continue;
    if (!t.criteria.length) findings.push({ file: t.file, id: t.id, rule: 'no-criteria', msg: 'no acceptance criteria (a ticket must say how to verify it)' });
    for (const c of t.criteria) for (const f of lintCriterion(`${t.id}#${c.n}`, c.text)) findings.push({ file: t.file, ...f });
  }
  return findings;
}

// ---- writing -------------------------------------------------------------------------------------------------------------
const gitHead = (root) => {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
};
const nextId = (init) => `T-${String(Math.max(0, ...init.tickets.map((t) => Number(t.id.replace(/\D/g, '')) || 0)) + 1).padStart(3, '0')}`;

function ticketText({ id, title, status, after, covers, risk, hitl, criteria, goal }) {
  const data = { id, title, status, after, covers };
  if (risk) data.risk = risk;
  if (hitl) data.hitl = hitl;
  const crit = criteria.length ? criteria.map((c, i) => `${i + 1}. ${c}`).join('\n') : '1. <state how a person verifies this slice>';
  return stringify(data, `\n## Goal\n${goal || title}\n\n## Acceptance criteria\n${crit}\n\n## Notes\n\n## Log\n- ${today()} created (${status})\n`);
}

export function initInitiative(root, cfg, slug, title) {
  if (!SLUG_RE.test(slug)) throw new Error(`initiative name "${slug}" must be lowercase letters, digits and hyphens`);
  const file = path.join(ticketsRoot(root, cfg), slug, 'initiative.md');
  if (existsSync(file)) throw new Error(`initiative "${slug}" already exists`);
  write(file, stringify({ title: title || slug, status: 'in-progress', created: today() }, `\n## Goal\n\n## Constraints\n- \n\n## Requirements\n- REQ-01: WHEN <trigger>, the <system> shall <observable response>.\n\n## Done when\n- \n\n## Out of scope\n- \n`));
  return rel(root, file);
}

export function addTicket(root, cfg, slug, opts) {
  const init = readInitiative(root, cfg, slug);
  if (!init) throw new Error(`no initiative "${slug}"`);
  const id = nextId(init);
  const file = path.join(init.dir, 'tickets', `${id}-${slugify(opts.title)}.md`);
  write(file, ticketText({ id, title: opts.title, status: opts.status || 'draft', after: opts.after || [], covers: opts.covers || [], risk: opts.risk || '', hitl: opts.hitl || '', criteria: opts.criteria || [], goal: opts.goal }));
  return { id, file: rel(root, file) };
}

export function resolveTicket(root, cfg, ref) {
  const m = String(ref).match(/^(?:([a-z0-9-]+)\/)?(T-\d+)$/i);
  if (!m) throw new Error(`"${ref}" is not a ticket reference (use T-003 or <initiative>/T-003)`);
  const id = m[2].toUpperCase();
  const slugs = m[1] ? [m[1]] : listInitiatives(root, cfg);
  const hits = [];
  for (const s of slugs) {
    const init = readInitiative(root, cfg, s);
    const t = init?.tickets.find((x) => x.id === id);
    if (t) hits.push({ init, ticket: t });
  }
  if (!hits.length) throw new Error(`no ticket ${ref}`);
  if (hits.length > 1) throw new Error(`${id} exists in several initiatives (${hits.map((h) => h.init.slug).join(', ')}): use <initiative>/${id}`);
  return hits[0];
}

export function markTicket(root, cfg, ref, status, opts = {}) {
  if (!STATUSES.includes(status)) throw new Error(`unknown status "${status}". Use: ${STATUSES.join(', ')}`);
  const { init, ticket } = resolveTicket(root, cfg, ref);
  const from = ticket.status;
  if (from !== status && !opts.force && !(TRANSITIONS[from] || []).includes(status)) {
    throw new Error(`${ticket.id}: cannot go from ${from} to ${status}${TRANSITIONS[from]?.length ? ` (allowed: ${TRANSITIONS[from].join(', ')})` : ' (it is closed; use --force to reopen)'}`);
  }
  if (status === 'in-progress' && !opts.force) {
    const waiting = analyze(init).rows.find((r) => r.id === ticket.id)?.waiting || [];
    if (waiting.length) throw new Error(`${ticket.id} cannot start yet: ${waiting.join('; ')} (build those first, or use --force)`);
  }
  if (status === 'blocked' && !opts.blocked && !opts.note) throw new Error('blocking a ticket needs --blocked "<reason>"');
  const file = path.join(root, ticket.file);
  const { data, body } = parse(read(file));
  data.status = status;
  if (status === 'in-progress' && !data.baseline) {
    const head = opts.baseline || gitHead(root);
    if (head) data.baseline = head; // the commit before the work starts: reviews and retrospectives diff from here
  }
  if (status === 'blocked') data.blocked_reason = opts.blocked || opts.note;
  else delete data.blocked_reason;
  if (opts.assignee) data.assignee = opts.assignee;
  const line = `- ${today()} ${status}${opts.note ? `: ${opts.note}` : ''}`;
  const newBody = /^## Log\s*$/m.test(body) ? `${body.replace(/\s*$/, '')}\n${line}\n` : `${body.replace(/\s*$/, '')}\n\n## Log\n${line}\n`;
  write(file, stringify(data, newBody));
  return { id: ticket.id, from, to: status, initiative: init.slug, baseline: data.baseline || '' };
}

// ---- importing the planner's slice ---------------------------------------------------------------------------------------
const HEAD = /^(Initiative|Title|Goal|Constraints|Requirements|Done when|Out of scope|Open questions|Tickets):[ \t]*(.*)$/;
export function parseSlice(text) {
  const errors = [];
  const sec = {};
  let cur = null;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(HEAD);
    if (h) {
      cur = h[1];
      sec[cur] = h[2] ? [h[2]] : [];
    } else if (cur) sec[cur].push(line);
  }
  for (const k of ['Initiative', 'Title', 'Requirements', 'Tickets']) if (!sec[k] || !sec[k].join('').trim()) errors.push(`missing section "${k}:"`);
  const slug = (sec.Initiative || [''])[0].trim();
  if (slug && !SLUG_RE.test(slug)) errors.push(`Initiative "${slug}" must be lowercase letters, digits and hyphens`);
  const bullets = (k) => (sec[k] || []).map((l) => l.match(/^\s*[-*]\s+(.+?)\s*$/)).filter(Boolean).map((m) => m[1]);
  const requirements = [];
  for (const l of sec.Requirements || []) {
    const m = l.match(REQ_LINE);
    if (m) requirements.push({ id: m[1], text: m[2] });
  }
  const tickets = [];
  let t = null;
  let inCrit = false;
  const fresh = (n, title) => ({ n: Number(n), title, covers: [], after: [], risk: '', hitl: '', criteria: [] });
  for (const line of sec.Tickets || []) {
    const start = line.match(/^\s{0,3}(\d+)\.\s+(.+?)\s*$/); // a ticket starts at shallow indent
    const field = line.match(/^\s+(Covers|After|Risk|HITL|Criteria):[ \t]*(.*)$/);
    if (start) {
      t = fresh(start[1], start[2]);
      tickets.push(t);
      inCrit = false;
    } else if (t && field) {
      inCrit = field[1] === 'Criteria';
      const v = field[2].trim();
      if (field[1] === 'Covers') t.covers = v.split(/[,\s]+/).filter(Boolean);
      else if (field[1] === 'After') t.after = /^(none|-)?$/i.test(v) ? [] : v.split(/[,\s]+/).filter(Boolean);
      else if (field[1] === 'Risk') t.risk = v.toLowerCase();
      else if (field[1] === 'HITL') t.hitl = v;
      else if (v) t.criteria.push(v);
    } else if (t && inCrit) {
      const b = line.match(/^\s*[-*]\s+(.+?)\s*$/) || line.match(/^\s{4,}\d+[.)]\s+(.+?)\s*$/); // deeper-indented numbers are criteria
      if (b) t.criteria.push(b[1]);
    }
  }
  return {
    errors,
    slug,
    title: (sec.Title || [''])[0].trim(),
    goal: (sec.Goal || []).map((l) => l.trim()).filter(Boolean).join(' '),
    constraints: bullets('Constraints'),
    requirements,
    doneWhen: bullets('Done when'),
    outOfScope: bullets('Out of scope'),
    openQuestions: bullets('Open questions').filter((q) => !/^none\.?$/i.test(q)),
    tickets,
  };
}

export function importSlice(root, cfg, text, { dryRun = false } = {}) {
  const s = parseSlice(text);
  const errors = [...s.errors];
  if (!s.requirements.length && !s.errors.some((e) => e.includes('Requirements'))) errors.push('no requirement lines found (use "- REQ-01: WHEN ..., the <system> shall ...")');
  if (!s.tickets.length && !s.errors.some((e) => e.includes('Tickets'))) errors.push('no tickets found (number them "1. <title>")');
  const reqIds = new Set(s.requirements.map((r) => r.id));
  if (reqIds.size !== s.requirements.length) errors.push('duplicate requirement ids');
  s.tickets.forEach((t, i) => {
    const label = `ticket ${i + 1} "${t.title}"`;
    t.n = i + 1;
    if (!t.criteria.length) errors.push(`${label}: no Criteria`);
    for (const c of t.covers) if (!reqIds.has(c)) errors.push(`${label}: Covers ${c}, which is not a requirement`);
    for (const a of t.after) {
      const n = Number(String(a).replace('#', ''));
      if (!Number.isInteger(n) || n < 1 || n > s.tickets.length) errors.push(`${label}: After "${a}" must be like #1`);
      else if (n >= t.n) errors.push(`${label}: After #${n} must be an EARLIER ticket`);
    }
    if (t.risk && !['low', 'medium', 'high'].includes(t.risk)) errors.push(`${label}: Risk must be low, medium or high`);
  });
  const covered = new Set(s.tickets.flatMap((t) => t.covers));
  for (const r of s.requirements) if (!covered.has(r.id)) errors.push(`requirement ${r.id} is not covered by any ticket`);
  const exists = s.slug && existsSync(path.join(ticketsRoot(root, cfg), s.slug, 'initiative.md'));
  if (exists) errors.push(`initiative "${s.slug}" already exists: choose another name, or add tickets to it with \`tickets add\``);

  // lint the wording (advice only)
  const lintFindings = [];
  for (const r of s.requirements) for (const f of lintRequirement(r.id, r.text)) lintFindings.push(f);
  s.tickets.forEach((t) => t.criteria.forEach((c, i) => lintFindings.push(...lintCriterion(`#${t.n}.${i + 1}`, c))));

  const summary = { ok: errors.length === 0, errors, lint: lintFindings, initiative: s.slug, title: s.title, goal: s.goal, openQuestions: s.openQuestions, requirements: s.requirements.map((r) => ({ id: r.id, text: r.text })), tickets: s.tickets.map((t) => ({ n: t.n, title: t.title, covers: t.covers, after: t.after, risk: t.risk, hitl: t.hitl, criteria: t.criteria })) };
  if (errors.length || dryRun) return { ...summary, written: [] };

  const written = [];
  const body = `\n## Goal\n${s.goal || s.title}\n\n## Constraints\n${s.constraints.map((c) => `- ${c}`).join('\n') || '- (none stated)'}\n\n## Requirements\n${s.requirements.map((r) => `- ${r.id}: ${r.text}`).join('\n')}\n\n## Done when\n${s.doneWhen.map((c) => `- ${c}`).join('\n') || '- all tickets are done'}\n\n## Out of scope\n${s.outOfScope.map((c) => `- ${c}`).join('\n') || '- (none stated)'}\n`;
  const ifile = path.join(ticketsRoot(root, cfg), s.slug, 'initiative.md');
  write(ifile, stringify({ title: s.title, status: 'in-progress', created: today() }, body));
  written.push(rel(root, ifile));
  const ids = [];
  for (const t of s.tickets) {
    const id = `T-${String(t.n).padStart(3, '0')}`;
    ids.push(id);
    const file = path.join(ticketsRoot(root, cfg), s.slug, 'tickets', `${id}-${slugify(t.title)}.md`);
    write(file, ticketText({ id, title: t.title, status: 'ready', after: t.after.map((a) => ids[Number(String(a).replace('#', '')) - 1]), covers: t.covers, risk: t.risk, hitl: t.hitl, criteria: t.criteria }));
    written.push(rel(root, file));
  }
  return { ...summary, written };
}
