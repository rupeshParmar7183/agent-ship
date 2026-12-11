#!/usr/bin/env node
// PreToolUse hook for Bash. Blocks risky commands deterministically (exit 2 = block).
// Layers: (1) rules for everyone, (2) extra rules for any subagent, (3) read-only allowlist for the reviewer.
// Project-specific patterns come from .claude/ship.config.json (guards.*). These are guardrails against
// mistakes, not a security boundary.
import { readFileSync } from 'node:fs';
import { loadConfig, blockedRules, agentRole, projectRoot } from '../lib/config.mjs';

let input;
try {
  input = JSON.parse(readFileSync(0, 'utf8'));
} catch {
  process.exit(0); // never break the session on malformed input
}

const cfg = loadConfig(projectRoot());
const cmd = String(input.tool_input?.command ?? '');
const agent = agentRole(input.agent_type); // empty in the main session (the coordinator)
const deny = (why) => {
  process.stderr.write(`Blocked by agent-ship guard-bash: ${why}\n`);
  process.exit(2);
};

// Split into simple commands on && || ; | and newlines, but not inside quotes (so grep "a\|b" stays one command).
function splitSegments(text) {
  const out = [];
  let cur = '';
  let q = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      cur += c;
      if (c === '\\' && q === '"') cur += text[++i] ?? '';
      else if (c === q) q = null;
      continue;
    }
    if (c === '\\') {
      cur += c + (text[++i] ?? '');
    } else if (c === '"' || c === "'") {
      q = c;
      cur += c;
    } else if (c === ';' || c === '\n' || c === '|' || (c === '&' && text[i + 1] === '&')) {
      out.push(cur);
      cur = '';
      if ((c === '|' || c === '&') && text[i + 1] === c) i++;
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}
const segments = splitSegments(cmd);
const words = (seg) => seg.split(/\s+/).filter(Boolean);
const stripEnv = (toks) => {
  const t = [...toks];
  while (t.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t[0])) t.shift();
  return t;
};

// ---- (1) Everyone, including the main session ----------------------------------------------------
for (const r of blockedRules(cfg, false)) if (r.re.test(cmd)) deny(r.reason);
if (/\bgit\s+push\b/.test(cmd) && /(\s--force\b|\s--force-with-lease\b|\s-f\b)/.test(cmd)) deny('force-pushing is not allowed.');
if (/\b(drop\s+(table|database|schema)|truncate\s+table)\b/i.test(cmd)) deny('destructive SQL (DROP/TRUNCATE) must be run by a human, not an agent.');
const DANGEROUS_TARGETS = new Set(['/', '/*', '~', '~/', '$HOME', '.', '..', '*', './*']);
for (const seg of segments) {
  const t = stripEnv(words(seg));
  if (t[0] !== 'rm') continue;
  const flags = t.filter((w) => /^-[A-Za-z]+$/.test(w)).join('');
  const targets = t.slice(1).filter((w) => !w.startsWith('-'));
  if (/r/i.test(flags) && /f/.test(flags) && targets.some((x) => DANGEROUS_TARGETS.has(x))) deny('recursive force-delete of a root, home, or whole-directory target.');
}

if (!agent) process.exit(0); // the coordinator/main session stops here

// ---- (2) Any subagent -------------------------------------------------------------------------------
const GIT_WRITE = /\bgit\s+(push|commit|merge|rebase|reset|checkout|switch|stash|clean|cherry-pick|tag|restore|add|rm|mv|am|apply|branch\s+-[dDmM])\b/;
if (GIT_WRITE.test(cmd)) deny('subagents must not change git state. The coordinator (/ship) commits; leave your changes in the working tree.');
for (const r of blockedRules(cfg, true)) if (r.re.test(cmd)) deny(r.reason);
if (/tickets\.mjs\s+(mark|add|import|init)\b/.test(cmd)) deny('subagents may read tickets (status, next, show, trace) but only the coordinator changes them.');
if (/(^|[\s/'"=])\.env(\.[\w-]+)?($|[\s'"])/.test(cmd) && !/\.env\.(example|sample|template)\b/.test(cmd)) deny('do not read or write .env files; they hold secrets.');

// ---- (3) reviewer: read-only ---------------------------------------------------------------------------
if (agent === 'senior-dev') {
  const cleaned = cmd.replace(/\d?>&\d|\d?>\s*\/dev\/null/g, '');
  if (/>/.test(cleaned)) deny('the reviewer is read-only: no output redirection.');
  if (/\$\(|`|<\(/.test(cmd)) deny('the reviewer may not use command substitution.');
  const READ_ONLY = new Set(['ls', 'cat', 'head', 'tail', 'wc', 'grep', 'rg', 'find', 'pwd', 'git', 'echo', 'printf', 'true', 'sort', 'uniq', 'cut', 'tr', 'diff', 'stat', 'basename', 'dirname', 'realpath', 'cd', 'which']);
  const GIT_READ = new Set(['diff', 'log', 'status', 'show', 'rev-parse', 'ls-files', 'blame', 'merge-base', 'cat-file', 'rev-list', 'diff-tree', 'grep', 'show-ref', 'for-each-ref', 'ls-tree', 'shortlog', 'describe', 'name-rev']);
  // `git branch` is only allowed for listing (never create/delete/rename).
  const branchIsListing = (args) => {
    const OK = new Set(['-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '-l', '--list', '--show-current', '--no-color', '--color', '--contains', '--merged', '--no-merged', '--points-at']);
    const VALUE_FLAGS = new Set(['--contains', '--merged', '--no-merged', '--points-at']);
    const listMode = args.includes('--list') || args.includes('-l');
    return args.every((a, i) => (a.startsWith('-') ? OK.has(a) : VALUE_FLAGS.has(args[i - 1]) || listMode));
  };
  for (const seg of segments) {
    const t = stripEnv(words(seg));
    if (!t.length) continue;
    if (!READ_ONLY.has(t[0])) deny(`the reviewer may only run read-only commands (got "${t[0]}").`);
    if (t[0] === 'git') {
      const sub = t.slice(1).find((w) => !w.startsWith('-'));
      const rest = t.slice(t.indexOf(sub) + 1);
      if (!GIT_READ.has(sub) && !(sub === 'branch' && branchIsListing(rest))) deny(`the reviewer may only use read-only git subcommands (got "${sub}"${sub === 'branch' ? ': listing only' : ''}).`);
    }
    if (t[0] === 'find' && /-(delete|exec|execdir|fprint|fls|ok)\b/.test(seg)) deny('the reviewer may not use find with -delete/-exec.');
  }
}

process.exit(0);
