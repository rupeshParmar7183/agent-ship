// Minimal front matter reader/writer for ticket files. Zero dependencies.
// Supported values: strings (bare or "double quoted"), numbers, true/false, and flat lists like [T-001, "a, b"].
// Writing re-serializes only the front matter; the Markdown body is returned and written back untouched.

const splitList = (inner) => {
  const items = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (c === '"' && inner[i - 1] !== '\\') q = !q;
    if (c === ',' && !q) {
      items.push(cur);
      cur = '';
    } else cur += c;
  }
  if (cur.trim() || items.length) items.push(cur);
  return items.map((s) => s.trim()).filter((s) => s !== '');
};

export function parseValue(raw) {
  const v = raw.trim();
  if (v === '') return '';
  if (v.startsWith('[') && v.endsWith(']')) return splitList(v.slice(1, -1)).map(parseValue);
  if (v.startsWith('"') && v.endsWith('"')) {
    try {
      return JSON.parse(v);
    } catch {
      return v.slice(1, -1);
    }
  }
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (/^-?\d+$/.test(v)) return Number(v);
  return v;
}

export function parse(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/);
  if (!m) return { data: {}, body: text, hasFrontmatter: false };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):(?:\s+(.*)|\s*)$/);
    if (kv) data[kv[1]] = parseValue(kv[2] ?? '');
  }
  return { data, body: m[2], hasFrontmatter: true };
}

const needsQuote = (s) => s === '' || /^[\s]|[\s]$/.test(s) || /[:#"[\]{},]/.test(s) || /^(true|false|-?\d+)$/.test(s) || /^[-?>|*&!%@`']/.test(s);
export function formatValue(v) {
  if (Array.isArray(v)) return `[${v.map((x) => (typeof x === 'string' && needsQuote(x) ? JSON.stringify(x) : String(x))).join(', ')}]`;
  if (typeof v === 'string') return needsQuote(v) ? JSON.stringify(v) : v;
  return String(v);
}

export function stringify(data, body = '') {
  const lines = Object.entries(data)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${k}: ${formatValue(v)}`);
  return `---\n${lines.join('\n')}\n---\n${body.startsWith('\n') ? body.slice(1) : body}`;
}
