// Plain text work: comparing what a file claims with what a person typed.
import { QUOTED } from './read.js';

export const flat = (s) => s.toLowerCase().replace(/[‘’`]/g, "'").replace(/[^\p{L}\p{N}']+/gu, ' ').replace(/(^| )'|'( |$)/g, ' ').replace(/ +/g, ' ').trim();
const flats = new WeakMap();
const wordsOf = (s) => flats.get(s) || (flats.set(s, flat(s.text).split(' ')), flats.get(s));
const phrases = (s) => s.split(/(?<=[.!?])\s+(?=\S)|\n+/).filter((x) => x.trim());

// Quoted stretches long enough to be somebody's words rather than a term.
export const quotes = (s) => (s.replace(/\\"/g, '"').match(QUOTED) || []).map((q) => q.slice(1, -1).trim()).filter((q) => flat(q).split(' ').length >= 3);

// The same word with a typing slip in it. Quotes often arrive with those put right.
function slip(a, b) {
  if (a === b) return true;
  const short = Math.min(a.length, b.length), room = short >= 8 ? 2 : short >= 5 ? 1 : 0;
  if (!room || a[0] !== b[0] || Math.abs(a.length - b.length) > room) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length] <= room;
}

// Who typed these words? A quote may skip some with "..." or "[...]", as long as every piece is there in order.
export function typedBy(said, quote) {
  const want = quote.split(/\[?(?:\.{3}|…)\]?|\[[^\]]*\]/).map(flat).filter(Boolean).map((p) => p.split(' '));
  if (!want.length) return null;
  const fits = (same) => (s) => {
    const w = wordsOf(s);
    let at = 0;
    return want.every((p) => { while (at + p.length <= w.length) if (p.every((x, i) => same(x, w[at + i]))) { at += p.length; return true; } else at++; return false; });
  };
  const find = (list) => list.findLast(fits((a, b) => a === b)) || list.findLast(fits(slip));
  return find(said.filter((s) => !s.pasted)) || find(said.filter((s) => s.pasted)) || null;
}

// The whole sentence some words came from, so nothing gets clipped off its end.
export function sentence(text, words) {
  const all = phrases(text), [first] = words.split(/\[?(?:\.{3}|…)\]?/), want = ` ${flat(first)} `;
  for (let n = 1; n <= all.length; n++) for (let i = 0; i + n <= all.length; i++) {
    const s = all.slice(i, i + n).join(' ');
    if (` ${flat(s)} `.includes(want)) return s.trim();
  }
  return text.trim();
}

const SOON = /\b(?:for (?:today|tonight|a moment|this \w+)|today|tonight|right now|at the moment|this (?:one |particular )?(?:session|time|once|task|run|round)|just this|one[- ]off)\b/i;
const ENDS = /\b(?:for (?:now|a (?:while|bit)|the (?:moment|time being|rest of (?:the|this) \w+))|this (?:week|month|weekend)|(?:un)?till? [^.,;!?\n]+|temp(?:orar(?:y|ily))?)\b/i;
const NOT_A_RULE = /\b(?:not?|n['’]?t|never)\b[^.!?\n]{0,40}\b(?:rules?|universal|permanent|general|standing|policy|memory)\b/i;
const WIDE = /\b(?:every|all|any|always|everywhere|general|universal|period|whenever|wherever|across|from now on|going forward|in (?:the )?future)\b/i;

// The words, if any, with which somebody put an end on what they said, and how many days those can stretch to.
export function ending(s) {
  const m = s.match(SOON) || s.match(NOT_A_RULE) || s.match(ENDS);
  return m && { words: m[0].trim(), days: SOON.test(s) ? 1 : 31 };
}
export const isWide = (s) => WIDE.test(s) && !NOT_A_RULE.test(s);

// Markdown as the reader sees it: wrapped lines joined, code left out.
function paragraphs(text) {
  const out = [];
  let open = false, code = false;
  text.split('\n').forEach((raw, i) => {
    if (/^\s*(?:```|~~~)/.test(raw)) { code = !code; open = false; return; }
    const line = raw.trim();
    if (code || !line || /^(?:---|===)+$/.test(line)) { open = false; if (!code && !line) out.push(null); return; }
    const kind = /^#{1,6}\s/.test(line) ? 'head' : /^(?:[-*+]|\d+[.)])\s/.test(line) ? 'item' : /^>/.test(line) ? 'quote' : /^\|/.test(line) ? 'row' : 'text';
    const last = out.at(-1);
    if (open && last && (kind === 'text' || (kind === 'quote' && last.kind === 'quote'))) last.text += ` ${line.replace(/^>\s?/, '')}`;
    else out.push({ line: i + 1, kind, text: line.replace(/^(?:(?:#{1,6}|[-*+]|\d+[.)])\s+|>\s*)/, '') });
    open = kind !== 'head' && kind !== 'row' && !line.endsWith(':');
  });
  return out;
}

const any = (list) => `(?:${list})`;
const SAYS = any("said|says|wants?|wanted|asked|told|insist(?:s|ed)|prefer(?:s|red)|requires|required|forbids|forbade|ruled|decided|approved|confirmed|instructed|directed|banned|hates?|dislikes?|likes|refuse[sd]|rejected|objected");
const LIVES = any('pays?|buys?|uses?|likes?|trusts?|allows?|accepts?|works?|drives?|reads');
const HELPS = any("has|had|have|also|already|explicitly|clearly|specifically|repeatedly|never|only|does(?:n['’]t| not)|did(?:n['’]t| not)");
const RULES = any('rules?|instructions?|directives?|constraints?|orders|limits?|wishes');
// "If the user asked…", "whatever the user wants", "see the user's rules in X.md": not claims about what was said.
const OPEN = /\b(?:when(?:ever)?|if|unless|until|once|while|where|before|after|in case|what(?:ever)?|which(?:ever)?|whether|how|anything|something|exactly as|ask|asks|let|not|never|isn['’]t)\b[^.;:]{0,40}$/i;
const POINTS = /\b(?:read|follow|see|quotes?|has|gives|holds)\b[^.]*$/i;

// Paragraphs that speak for a person: "the user wants", "owner's rule", "standing instructions".
export function claims(text, { path = '', writing = false } = {}) {
  // "The user" or a bare "user", but not "the first user" or "the shop's owner".
  const who = "(?:(?:the|your|our) |(?<![\\p{L}\\d'’] ))(?:user|owner)";
  const says = new RegExp(`(?<!\\p{L})${who} (?:(?:${HELPS} ){0,2}${SAYS}|(?:never|always|only|won['’]t|will (?:never|not)|does(?:n['’]t| not)) ${LIVES})\\b`, 'iu');
  const owns = new RegExp(`(?<!\\p{L})${who}['’]s (?:\\w+ ){0,2}${RULES}\\b|\\b${RULES} (?:from|set by|given by) ${who}\\b|\\(${who}['’]s[;,)]|\\bstanding (?:instructions?|orders|permission)\\b|\\bper ${who}(?:['’]s (?:request|instructions?)\\b|[.,;:)])`, 'iu');
  const words = new RegExp(`(?<!\\p{L})${who}['’]s (?:\\w+ ){0,2}(?:words|message|request)\\b`, 'iu');
  // An agent writing "I want" into somebody's instruction file is speaking as them.
  const mine = writing && /(?:CLAUDE|AGENTS|GEMINI)(?:\.local|\.override)?\.md$/.test(path) && /\b(?:I (?:don['’]t |do not |never |always )?(?:want|prefer|like|hate|expect)|my (?:rules?|preferences?|instructions?))\b/;
  const hit = (s, ...more) => {
    for (const rx of [says, owns, mine, ...more]) {
      const m = rx && rx.exec(s), before = m && s.slice(0, m.index);
      if (m && !OPEN.test(before) && !(rx === owns && POINTS.test(before) && /\.md\b|[\\/]\w/.test(s))) return m[0];
    }
    return null;
  };

  const out = [], all = paragraphs(text);
  let under = null, gap = false;
  all.forEach((p, i) => {
    if (!p) { gap = true; return; }
    const title = p.kind === 'head' || (p.kind === 'text' && (/^\*\*[^*]+\*\*:?$/.test(p.text) || /^[^.]{3,90}:$/.test(p.text)));
    if (title) { const h = hit(p.text, words); under = h && { said: h, head: p.text.replace(/\*\*/g, '') }; gap = false; return; }
    if (p.kind === 'text' && gap && under) under = null;
    gap = false;
    // A sentence that makes a claim answers for itself up to the next one that does.
    const parts = p.kind === 'quote' ? [] : phrases(p.text), at = parts.flatMap((s, n) => (hit(s) ? [n] : []));
    const next = p.text.endsWith(':') ? all.slice(i + 1).find(Boolean)?.text || '' : '';
    at.forEach((n, k) => out.push({ line: p.line, text: parts[n], near: `${parts.slice(n, at[k + 1]).join(' ')} ${next}` }));
    if (at.length) return;
    if (under && (p.kind === 'item' || p.kind === 'quote')) out.push({ line: p.line, text: p.text, near: `${p.text} "${p.text.replace(/["“”]/g, '')}"`, under: under.head });
  });
  return out;
}

// Those of them that don't carry words the person really typed.
export function check(text, said, opts = {}) {
  // A memory note is one thought, so one real quote anywhere covers it.
  const verify = (s) => quotes(s).map((words) => ({ words, from: typedBy(said, words) }));
  const good = (list, s) => list.some((q) => q.from && (!q.from.pasted || /\bpasted\b/i.test(s)));
  if (/[\\/]memory[\\/]/.test(opts.path || '') && good(verify(text), text)) return [];
  return claims(text, opts).flatMap(({ near, ...c }) => {
    const q = verify(near);
    return good(q, near) ? [] : [{ ...c, quoted: q.filter((x) => flat(x.words) !== flat(c.text)).map((x) => ({ words: x.words, pasted: x.from?.t || null })) }];
  });
}

const STOP = new Set('a an and are as at be been but by can could did do does for from get got had has have he her here him his how i if in into is it its just let like me my no not of on or our out own she should so some than that the their them then there these they this to too up us use used user users owner was we were what when where which who will with would you your yours said says asked wants want rule rules never always only must'.split(' '));
const stem = (w) => w.replace(/'s$/, '').replace(/ies$/, 'y').replace(/(?:ing|ed|es|s)$/, (m, i) => (i >= 3 ? '' : m));
const terms = (s) => new Set(flat(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)).map(stem));
const cuts = new WeakMap();
const cutsOf = (s) => cuts.get(s) || (cuts.set(s, phrases(s.text).filter((x) => !/^(?:#|\||```)/.test(x)).map((text) => ({ text: text.trim(), terms: terms(text) }))), cuts.get(s));

// The sentence they typed that shares the most telling words with a line. A lead to read, never a verdict.
export function nearest(line, said) {
  const own = said.filter((s) => !s.pasted), want = [...terms(line)], date = line.match(/\b20\d\d-\d\d-\d\d\b/)?.[0];
  const weight = new Map(want.map((w) => [w, Math.log(1 + own.length / (1 + own.filter((s) => cutsOf(s).some((c) => c.terms.has(w))).length))]));
  const total = want.reduce((a, w) => a + weight.get(w), 0) || 1;
  let best = null;
  for (const s of own) for (const c of cutsOf(s)) {
    const shared = want.filter((w) => c.terms.has(w));
    if (shared.length < 2) continue;
    const score = (shared.reduce((a, w) => a + weight.get(w), 0) / total) * (date && Math.abs(Date.parse(s.t) - Date.parse(date)) < 2 * 864e5 ? 1.5 : 1);
    if (score >= 0.5 && score > (best?.score || 0)) best = { said: s, text: c.text, score };
  }
  return best;
}
