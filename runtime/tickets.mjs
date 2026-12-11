#!/usr/bin/env node
// Persistent tickets: split big work once, keep it in the repository, and always know what is next.
//   tickets.mjs init <initiative> ["Title"]                         create an initiative skeleton
//   tickets.mjs import <file> [--dry-run]                          create an initiative and its tickets from a planner's slice
//   tickets.mjs add <initiative> "Title" [--after T-001,T-002] [--covers REQ-01] [--hitl "text"] [--risk low|medium|high]
//   tickets.mjs status [initiative]                                every ticket, its status and what it waits on
//   tickets.mjs next [initiative]                                  what to do now: in progress, awaiting you, ready, blocked
//   tickets.mjs show <ticket>                                      print one ticket (T-003 or <initiative>/T-003)
//   tickets.mjs mark <ticket> <status> [--note "..."] [--blocked "reason"] [--force]
//   tickets.mjs trace [initiative]                                 which ticket covers each requirement
//   tickets.mjs lint [initiative] [--strict]                       advisory wording check (EARS style)
// Add --json to any command for machine-readable output. Statuses: draft ready in-progress in-review built done blocked dropped.
// A build ends at "built". Only a human marks a ticket "done".
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadConfig, projectRoot } from './lib/config.mjs';
import { STATUSES, addTicket, analyze, importSlice, initInitiative, lint, listInitiatives, markTicket, nextReport, readInitiative, resolveTicket, trace } from './lib/tickets.mjs';

const args = process.argv.slice(2);
const cmd = args.shift();
const flag = (n) => args.includes(n);
const value = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
const positional = args.filter((a, i) => !a.startsWith('--') && !['--after', '--covers', '--hitl', '--risk', '--note', '--blocked', '--assignee', '--baseline'].includes(args[i - 1]));
const json = flag('--json');
const root = projectRoot();
const cfg = loadConfig(root);
const fail = (msg, code = 2) => {
  console.error(`tickets: ${msg}`);
  process.exit(code);
};
const out = (obj, text) => console.log(json ? JSON.stringify(obj, null, 2) : text);
const list = (v) => (v ? String(v).split(/[,\s]+/).filter(Boolean) : []);

function initiativesFor(slug) {
  const slugs = slug ? [slug] : listInitiatives(root, cfg);
  if (!slugs.length) fail(`no initiatives yet. Create one with "tickets.mjs import <file>" or "tickets.mjs init <name>"`, 2);
  return slugs.map((s) => readInitiative(root, cfg, s) || fail(`no initiative "${s}"`));
}

try {
  switch (cmd) {
    case 'init': {
      if (!positional[0]) fail('usage: init <initiative> ["Title"]');
      const file = initInitiative(root, cfg, positional[0], positional[1]);
      out({ ok: true, file }, `created ${file}`);
      break;
    }
    case 'import': {
      const f = positional[0];
      if (!f || !existsSync(path.resolve(root, f))) fail('usage: import <file> [--dry-run]');
      const r = importSlice(root, cfg, readFileSync(path.resolve(root, f), 'utf8'), { dryRun: flag('--dry-run') });
      out(r, [r.ok ? (flag('--dry-run') ? 'slice is valid (dry run, nothing written)' : `imported "${r.initiative}": ${r.written.length} files`) : 'slice has errors:', ...r.errors.map((e) => `  ✗ ${e}`), ...r.lint.map((l) => `  ⚠ ${l.id}: ${l.msg}`), ...r.written.map((w) => `  + ${w}`)].join('\n'));
      process.exit(r.ok ? 0 : 1);
      break;
    }
    case 'add': {
      if (!positional[0] || !positional[1]) fail('usage: add <initiative> "Title" [--after ..] [--covers ..]');
      const r = addTicket(root, cfg, positional[0], { title: positional[1], after: list(value('--after')), covers: list(value('--covers')), hitl: value('--hitl') || '', risk: value('--risk') || '' });
      out({ ok: true, ...r }, `created ${r.id} (${r.file})`);
      break;
    }
    case 'status': {
      const all = initiativesFor(positional[0]).map((init) => ({ init, a: analyze(init) }));
      out(
        all.map(({ init, a }) => ({ initiative: init.slug, title: init.title, tickets: a.rows.map((t) => ({ id: t.id, title: t.title, status: t.status, after: t.after, covers: t.covers, waiting: t.waiting })), problems: a.problems })),
        all.map(({ init, a }) => [`${init.slug}: ${init.title}`, ...a.rows.map((t) => `  ${t.id}  ${t.status.padEnd(11)} ${t.title}${t.waiting.length ? `   (waits: ${t.waiting.join('; ')})` : ''}`), ...a.problems.map((p) => `  ✗ ${p.ticket}: ${p.msg}`)].join('\n')).join('\n\n'),
      );
      process.exit(all.some(({ a }) => a.problems.length) ? 1 : 0);
      break;
    }
    case 'next': {
      const reports = initiativesFor(positional[0]).map(nextReport);
      const fmt = (r) => {
        const L = [`${r.initiative}: ${r.done}/${r.total} done`];
        const sec = (name, items, f = (t) => `${t.id} ${t.title}`) => items.length && L.push(`  ${name}:`, ...items.map((t) => `    ${f(t)}`));
        sec('In progress', r.in_progress, (t) => `${t.id} ${t.title} (${t.status})`);
        sec('Built, waiting for YOU to review and mark done', r.awaiting_human, (t) => `${t.id} ${t.title}   ->  tickets.mjs mark ${t.id} done`);
        sec('Ready to build', r.ready, (t) => `${t.id} ${t.title}${t.status === 'draft' ? ' (draft: refine first)' : ''}   ->  /ship ${t.id}`);
        sec('Blocked', r.blocked, (t) => `${t.id} ${t.title}: ${t.why}`);
        if (r.total && r.done + r.dropped === r.total) L.push('  Everything is done. Run the retrospective: /ship-retro ' + r.initiative);
        r.problems.forEach((p) => L.push(`  ✗ ${p.ticket}: ${p.msg}`));
        return L.join('\n');
      };
      out(json && reports.length === 1 ? reports[0] : reports, reports.map(fmt).join('\n\n'));
      break;
    }
    case 'show': {
      if (!positional[0]) fail('usage: show <ticket>');
      const { init, ticket } = resolveTicket(root, cfg, positional[0]);
      const text = readFileSync(path.join(root, ticket.file), 'utf8');
      out({ initiative: init.slug, ...Object.fromEntries(Object.entries(ticket).filter(([k]) => !['body', 'data'].includes(k))), text }, text);
      break;
    }
    case 'mark': {
      if (!positional[0] || !positional[1]) fail(`usage: mark <ticket> <${STATUSES.join('|')}> [--note ".."]`);
      const r = markTicket(root, cfg, positional[0], positional[1], { note: value('--note'), blocked: value('--blocked'), assignee: value('--assignee'), baseline: value('--baseline'), force: flag('--force') });
      out({ ok: true, ...r }, `${r.id}: ${r.from} -> ${r.to}${r.baseline && r.to === 'in-progress' ? ` (baseline ${r.baseline.slice(0, 8)})` : ''}`);
      break;
    }
    case 'trace': {
      const all = initiativesFor(positional[0]).map((i) => trace(i));
      const bad = all.some((t) => t.uncovered.length || t.unknown_covers.length);
      out(all.length === 1 ? all[0] : all, all.map((t) => [`${t.initiative}: ${t.requirements.length} requirements`, ...t.requirements.map((r) => `  ${r.id}  ${r.tickets.length ? r.tickets.join(', ') : '✗ NOT COVERED'}${r.done ? '  (done)' : ''}`), ...t.unknown_covers.map((u) => `  ✗ ${u.ticket} covers unknown ${u.requirement}`), ...t.tickets_without_requirements.map((id) => `  ⚠ ${id} covers no requirement`)].join('\n')).join('\n\n'));
      process.exit(bad ? 1 : 0);
      break;
    }
    case 'lint': {
      const findings = initiativesFor(positional[0]).flatMap((i) => lint(i));
      out({ findings }, findings.length ? findings.map((f) => `${f.file}${f.line ? ':' + f.line : ''}  ${f.id || ''} [${f.rule}] ${f.msg}`).join('\n') : 'no findings');
      process.exit(flag('--strict') && findings.length ? 1 : 0);
      break;
    }
    default:
      fail('commands: init import add status next show mark trace lint (see the header of this script)', 2);
  }
} catch (e) {
  fail(e.message);
}
