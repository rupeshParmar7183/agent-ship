// Advisory lint for requirement statements and acceptance criteria. Modeled on the EARS patterns
// (Easy Approach to Requirements Syntax): "The <system> shall ...", "WHEN <trigger>, the <system> shall ...",
// "WHILE <state>, ...", "IF <condition>, THEN the <system> shall ...", "WHERE <feature>, ...".
// Findings are advice, never a hard failure (unless the caller asks for --strict).

const VAGUE = [
  [/\b(fast|quick(?:ly)?|slow(?:ly)?|user[- ]friendly|easy|easily|simple|simply|intuitive(?:ly)?|robust|flexible|efficient(?:ly)?|seamless(?:ly)?|modern|clean)\b/i, 'vague word'],
  [/\b(appropriate(?:ly)?|adequate(?:ly)?|reasonable|reasonably|sufficient(?:ly)?|as needed|if possible|where possible|as required)\b/i, 'unmeasurable qualifier'],
  [/\b(etc\.?|and\/or|and so on|tbd|todo)\b/i, 'open-ended wording'],
  [/\b(should|might|could|ideally|probably|maybe)\b/i, 'weak verb (a requirement says "shall")'],
];
const KEYWORD = /^(WHEN|WHILE|IF|WHERE)\b/;
const MAX_WORDS = 35;

// Words in `code` spans and ALL-CAPS identifiers (an enum value such as EASY) are names, not vague adjectives.
const prose = (t) => t.replace(/`[^`\n]*`/g, ' ');
const isName = (w) => w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w) && !/^(TBD|TODO)$/.test(w);
function vagueFindings(t) {
  const out = [];
  for (const [re, label] of VAGUE) {
    // the first match that is an ordinary word (an earlier ALL-CAPS name must not hide a later "Easy")
    const hit = [...prose(t).matchAll(new RegExp(re.source, 'gi'))].find((m) => !isName(m[0]));
    if (hit) out.push([label, hit[0]]);
  }
  return out;
}

export function lintRequirement(id, text) {
  const out = [];
  const add = (rule, msg) => out.push({ id, rule, msg });
  const t = text.trim();
  if (!/\bshall\b/i.test(t)) add('no-shall', 'a requirement states what the system "shall" do');
  const kw = t.match(KEYWORD);
  if (kw) {
    const before = t.split(/\bshall\b/i)[0] || '';
    if (/\bshall\b/i.test(t) && !before.includes(',')) add('ears-comma', `${kw[1]} clause should end with a comma before "the <system> shall"`);
    if (kw[1] === 'IF' && !/\bTHEN\b/i.test(t)) add('ears-then', 'an IF clause is followed by THEN');
  }
  if (/\bshall be (\w+(ed|en)|sent|made|done|given|shown|seen|set|put|run|read|built|kept|held|found|left|lost|paid|sold|told|taken)\b/i.test(t)) add('passive', 'passive voice hides the actor: say who does it');
  for (const [label, word] of vagueFindings(t)) add('vague', `${label}: "${word}"`);
  const words = t.split(/\s+/).filter(Boolean).length;
  if (words > MAX_WORDS) add('long', `${words} words (aim for ${MAX_WORDS} or fewer; one requirement per statement)`);
  if ((t.match(/\bshall\b/gi) || []).length > 1) add('compound', 'more than one "shall": split into separate requirements');
  return out;
}

export function lintCriterion(id, text) {
  const out = [];
  const t = text.trim();
  if (/^<.*>$/.test(t)) return [{ id, rule: 'placeholder', msg: 'unfilled placeholder: write how a person verifies this slice' }];
  for (const [label, word] of vagueFindings(t)) out.push({ id, rule: 'vague', msg: `${label}: "${word}" (a criterion must be checkable)` });
  if (t.split(/\s+/).length < 3) out.push({ id, rule: 'short', msg: 'too short to be checkable' });
  return out;
}
