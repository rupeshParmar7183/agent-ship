// Shared config loader for every agent-ship script. Zero dependencies.
// Resolution order (later wins): built-in DEFAULTS < auto-detected project facts < .claude/ship.config.json
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export const CONFIG_FILE = '.claude/ship.config.json';
// Personal overrides (gitignored). Same shape as the shared file; objects are merged key by key, lists are replaced.
export const LOCAL_CONFIG_FILE = '.claude/ship.config.local.json';

// Regexes are written as strings so they can live in JSON. They are matched case-insensitively against
// forward-slash relative paths (risk, tests) or against command text (guards).
const SENSITIVE = [
  { pattern: '(^|/)(auth|oauth|passport|sessions?)(/|\\.|-|_)', reason: 'auth/session' },
  { pattern: '(^|/)(guards?|permissions?|rbac|acl)(/|\\.)', reason: 'permissions/guards' },
  { pattern: '(^|/)(migrations?|prisma|drizzle|alembic)(/|\\.|$)|(^|/)db/(schema|migrate)', reason: 'database schema or migrations' },
  { pattern: '(^|/)schema\\.(prisma|sql|rb|ts|py)$', reason: 'database schema' },
  { pattern: '^\\.github/|^\\.gitlab-ci|^Jenkinsfile|^\\.circleci/', reason: 'CI/CD' },
  { pattern: '(^|/)(package\\.json|pnpm-lock\\.yaml|yarn\\.lock|package-lock\\.json|bun\\.lockb?|requirements[\\w.-]*\\.txt|pyproject\\.toml|poetry\\.lock|go\\.mod|go\\.sum|Cargo\\.(toml|lock)|Gemfile(\\.lock)?|composer\\.(json|lock))$', reason: 'dependencies' },
  { pattern: '(^|/)(Dockerfile[\\w.-]*|docker-compose[\\w.-]*\\.ya?ml|terraform|k8s|helm)(/|$)|\\.tf$', reason: 'infrastructure' },
  { pattern: '(^|/)\\.env', reason: 'secrets' },
  { pattern: '(payments?|billing|stripe|checkout)', reason: 'payments/billing' },
];

const BLOCKED_ALL = [
  { pattern: '\\bdrizzle-kit\\s+push\\b|\\bprisma\\s+db\\s+push\\b|\\bdb:push\\b', reason: 'schema push commands are interactive and can destroy data. Generate a migration instead.' },
  { pattern: '\\bprisma\\s+migrate\\s+reset\\b|\\brails\\s+db:(drop|reset)\\b|\\bsequelize(-cli)?\\s+db:(drop|migrate:undo:all)\\b', reason: 'destructive database reset.' },
];
const BLOCKED_SUBAGENTS = [
  { pattern: '\\bprisma\\s+migrate\\s+(deploy|dev)\\b|\\bdrizzle-kit\\s+migrate\\b|\\balembic\\s+upgrade\\b|\\brails\\s+db:migrate\\b|\\bdb:migrate\\b', reason: 'applying migrations changes a database. A human applies migrations; agents may only generate migration files.' },
  { pattern: '\\bseed:[\\w-]+|\\bdb:seed\\b|\\bprisma\\s+db\\s+seed\\b', reason: 'running seeds changes data. A human runs those.' },
];

export const DEFAULTS = {
  version: 1,
  project: '',
  instructionFiles: ['AGENTS.md', 'CLAUDE.md'],
  changelog: null, // e.g. "docs/CHANGELOG.md" -> developer adds a dated row there
  workspaces: [], // [{ name, path, pkg }]
  checks: {}, // name -> command string | { "_": rootCmd, "<workspace>": cmd } | false
  risk: { maxSmallFiles: 3, maxFiles: 10, sensitive: SENSITIVE, extraSensitive: [] }, // maxFiles: more than this in one ticket suggests splitting it
  guards: { blockedForAll: BLOCKED_ALL, blockedForSubagents: BLOCKED_SUBAGENTS, extraBlockedForAll: [], extraBlockedForSubagents: [] },
  tests: {
    patterns: [
      '\\.(spec|test)\\.[cm]?[jt]sx?$',
      '(^|/)(test|tests|__tests__|__mocks__|test-utils|spec)/',
      '_test\\.go$',
      '(^|/)test_[^/]+\\.py$|_test\\.py$',
      '(Test|Tests|Spec)\\.(java|kt|cs|swift)$',
      '_spec\\.rb$',
    ],
  },
  protectedFiles: ['pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb', 'bun.lock'],
  // Which AI tools get entry points (claude, copilot, cursor, gemini, codex, generic) and optional CI ("github").
  tools: ['claude'],
  ci: null,
  tickets: { dir: 'docs/ship' }, // where initiatives and tickets live (see tickets.mjs)
  // Project-specific wording rendered into the triage skill and the reviewer prompt (needs `agent-ship update`).
  triage: { notes: [] },
  review: { notes: [] },
};

const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
};

export function detectPackageManager(root) {
  if (existsSync(path.join(root, 'pnpm-lock.yaml')) || existsSync(path.join(root, 'pnpm-workspace.yaml'))) return 'pnpm';
  if (existsSync(path.join(root, 'bun.lockb')) || existsSync(path.join(root, 'bun.lock'))) return 'bun';
  if (existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(path.join(root, 'package.json'))) return 'npm';
  return null;
}

function workspaceGlobs(root) {
  const pkg = readJson(path.join(root, 'package.json'));
  const fromPkg = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages;
  if (fromPkg?.length) return fromPkg;
  const y = path.join(root, 'pnpm-workspace.yaml');
  if (existsSync(y)) {
    return [...readFileSync(y, 'utf8').matchAll(/^\s*-\s*["']?([^"'#\s]+)["']?/gm)].map((m) => m[1]);
  }
  return [];
}

export function detectWorkspaces(root) {
  const dirs = new Set();
  for (const g of workspaceGlobs(root)) {
    if (g.startsWith('!')) continue;
    if (g.endsWith('/*') || g.endsWith('/**')) {
      const base = path.join(root, g.replace(/\/\*+$/, ''));
      if (existsSync(base)) {
        for (const e of readdirSync(base, { withFileTypes: true })) if (e.isDirectory()) dirs.add(path.posix.join(g.replace(/\/\*+$/, ''), e.name));
      }
    } else dirs.add(g);
  }
  const out = [];
  for (const d of dirs) {
    const pkg = readJson(path.join(root, d, 'package.json'));
    if (!pkg) continue;
    out.push({ name: String(pkg.name || path.basename(d)).replace(/^@[^/]+\//, ''), path: d, pkg: pkg.name || path.basename(d), scripts: pkg.scripts || {} });
  }
  return out;
}

const SCRIPT_CANDIDATES = {
  typecheck: ['typecheck', 'type-check', 'check-types', 'tsc'],
  test: ['test'],
  build: ['build'],
  lint: ['lint:ci', 'lint-ci', 'lint:check', 'check:lint', 'lint'],
};

function pickScript(name, scripts) {
  for (const c of SCRIPT_CANDIDATES[name]) {
    const body = scripts?.[c];
    if (typeof body !== 'string') continue;
    if (name === 'test' && /no test specified/.test(body)) continue;
    if (name === 'lint' && /--fix|\bfix\b/.test(body)) continue; // never auto-fix from a check
    return c;
  }
  return null;
}

function scriptCmd(pm, script, ws) {
  if (!ws) return { pnpm: `pnpm run ${script}`, npm: `npm run ${script}`, yarn: `yarn run ${script}`, bun: `bun run ${script}` }[pm];
  return {
    pnpm: `pnpm --filter ${ws.pkg} run ${script}`,
    npm: `npm run ${script} --workspace ${ws.path}`,
    yarn: `yarn workspace ${ws.pkg} run ${script}`,
    bun: `bun run --cwd ${ws.path} ${script}`,
  }[pm];
}

export function detectChecks(root, pm, workspaces) {
  const pkg = readJson(path.join(root, 'package.json'));
  const checks = {};
  if (!pm) return checks;
  for (const name of Object.keys(SCRIPT_CANDIDATES)) {
    const entry = {};
    const rootScript = pickScript(name, pkg?.scripts);
    if (rootScript) entry._ = scriptCmd(pm, rootScript, null);
    for (const ws of workspaces) {
      const s = pickScript(name, ws.scripts);
      if (s) entry[ws.name] = scriptCmd(pm, s, ws);
    }
    if (Object.keys(entry).length) checks[name] = entry;
  }
  return checks;
}

export function detect(root) {
  const pm = detectPackageManager(root);
  const workspaces = detectWorkspaces(root);
  const pkg = readJson(path.join(root, 'package.json'));
  return {
    packageManager: pm,
    project: pkg?.name || path.basename(root),
    workspaces: workspaces.map(({ name, path: p, pkg: k }) => ({ name, path: p, pkg: k })),
    checks: detectChecks(root, pm, workspaces),
  };
}

export function loadConfig(root) {
  const detected = detect(root);
  const shared = readJson(path.join(root, CONFIG_FILE)) || {};
  const local = readJson(path.join(root, LOCAL_CONFIG_FILE)) || {};
  const file = { ...shared, ...local };
  for (const k of Object.keys(local)) {
    if (local[k] && typeof local[k] === 'object' && !Array.isArray(local[k]) && shared[k] && typeof shared[k] === 'object' && !Array.isArray(shared[k])) file[k] = { ...shared[k], ...local[k] };
  }
  const cfg = { ...DEFAULTS, ...detected, ...file };
  cfg.risk = { ...DEFAULTS.risk, ...(file.risk || {}) };
  cfg.guards = { ...DEFAULTS.guards, ...(file.guards || {}) };
  cfg.tests = { ...DEFAULTS.tests, ...(file.tests || {}) };
  cfg.triage = { ...DEFAULTS.triage, ...(file.triage || {}) };
  cfg.review = { ...DEFAULTS.review, ...(file.review || {}) };
  cfg.tickets = { ...DEFAULTS.tickets, ...(file.tickets || {}) };
  cfg.checks = { ...detected.checks, ...(file.checks || {}) };
  cfg.workspaces = file.workspaces || detected.workspaces;
  return cfg;
}

export const compile = (list) =>
  list
    .map((x) => (typeof x === 'string' ? { pattern: x, reason: 'blocked by config' } : x))
    .map((x) => ({ re: new RegExp(x.pattern, 'i'), reason: x.reason || 'blocked by config' }));

export const sensitiveRules = (cfg) => compile([...cfg.risk.sensitive, ...cfg.risk.extraSensitive]);
export const blockedRules = (cfg, subagent) =>
  compile(subagent ? [...cfg.guards.blockedForSubagents, ...cfg.guards.extraBlockedForSubagents] : [...cfg.guards.blockedForAll, ...cfg.guards.extraBlockedForAll]);

// Agent names reach hooks as "ship-tester" (project) or "agent-ship:ship-tester" (plugin). Normalize to "tester".
export const agentRole = (t) => String(t ?? '').split(':').pop().replace(/^ship-/, '');

// Command string for a configured check, or null. workspace "_" / undefined means the repo root.
export function checkCommand(cfg, name, workspace) {
  const c = cfg.checks?.[name];
  if (!c) return null;
  if (typeof c === 'string') return c;
  return c[workspace || '_'] || null;
}

export const projectRoot = () => path.resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd());
