const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const loose = (phrase) => phrase.trim().split(/[\s-]+/).map(esc).join('(?:\\s|-|\\\\n)+');
export const needle = (phrases) => new RegExp(phrases.map((p) => `(?<![A-Za-z0-9])${loose(p)}(?![A-Za-z0-9])`).join('|'), 'gi');

// A plain search for the longest word, in the three ways people write it. Fast enough to skim gigabytes.
export const skim = (phrases) => new RegExp([...new Set(phrases.flatMap((p) => {
  const w = p.split(/[^\p{L}\p{N}]+/u).sort((a, b) => b.length - a.length)[0].replace(/[^\x00-\x7f].*/, '');
  return [w, w.toLowerCase(), w.toUpperCase(), w[0].toUpperCase() + w.slice(1).toLowerCase()];
}))].map(esc).join('|'), 'g');

// The clause around a hit, so a change of wording shows.
function clause(text, at, len) {
  const stop = /[.!?;\n|]/;
  let a = at, b = at + len;
  while (a > 0 && at - a < 160 && !(stop.test(text[a - 1]) && /\s/.test(text[a] || ' '))) a--;
  while (b < text.length && b - at - len < 160 && !(stop.test(text[b]) && /\s|["*]/.test(text[b + 1] || ' '))) b++;
  return text.slice(a, b).replace(/\\n/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-*>"'“]+|[\s*"'”]+$/g, '');
}

// Every place a phrase turns up, oldest first.
export function trace(all, phrases) {
  const rx = needle(phrases), seen = new Set(), hits = [];
  for (const e of all) {
    rx.lastIndex = 0;
    const m = rx.exec(e.text);
    if (!m) continue;
    const text = clause(e.text, m.index, m[0].length), key = `${e.t}${e.kind}${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ ...e, text });
  }
  hits.sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  const yours = hits.filter((h) => h.kind === 'you');
  const theirs = hits.filter((h) => h.kind !== 'you' && h.kind !== 'pasted');
  return {
    phrases, hits, yours,
    carriers: new Set(theirs.map((h) => h.id)).size,
    files: [...new Set(theirs.filter((h) => h.kind === 'wrote' && h.path).map((h) => h.path))],
  };
}
