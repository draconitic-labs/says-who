// What was typed, and which of it was kept. Files that only ever grow, readable by nobody else.
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { typedIn } from './find.js';
import { ending, isWide, sentence, typedBy } from './words.js';

export const dir = () => process.env.SAYS_WHO_HOME || join(homedir(), '.says-who');
const path = (f) => join(dir(), f);
const read = (f) => (existsSync(path(f)) ? readFileSync(path(f), 'utf8') : '');
const all = (f) => read(f).split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const add = (f, rows) => {
  if (!rows.length) return;
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  appendFileSync(path(f), rows.map((r) => `${JSON.stringify(r)}\n`).join(''), { mode: 0o600 });
};

export const started = () => existsSync(path('said.jsonl'));
export const said = () => all('said.jsonl');
export function say(rows) {
  const key = (r) => `${r.t}${r.text}`, known = new Set(rows.length ? said().map(key) : []);
  add('said.jsonl', rows.filter((r) => !known.has(key(r)) && known.add(key(r))));
}

// Brings the record up to date from a session's own log, which marks what a person typed and what a program sent.
export async function catchUp(log) {
  if (!log || !existsSync(log)) return;
  const mark = `read-${createHash('sha256').update(log).digest('hex').slice(0, 16)}`, from = Number(read(mark)) || 0;
  if (statSync(log).size <= from) return;
  const { rows, end } = await typedIn(log, from);
  say(rows);
  mkdirSync(dir(), { recursive: true, mode: 0o700 });
  writeFileSync(path(mark), String(end), { mode: 0o600 });
}

const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const inside = (p, root) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

// Everything kept and not over, for one folder and session.
export function kept({ cwd, session, now = new Date() }) {
  const rows = all('kept.jsonl'), over = new Set(rows.map((r) => r.over)), here = real(cwd);
  return rows.filter((r) => r.id && !over.has(r.id) && (!r.date || now < new Date(`${r.date}T23:59:59`))
    && (r.where === 'everywhere' || inside(here, r.where)) && (r.until !== 'session' || r.session === session));
}

export function end(id) {
  const row = all('kept.jsonl').findLast((r) => r.id === id);
  if (row) add('kept.jsonl', [{ over: id, t: new Date().toISOString() }]);
  return row;
}

export class Refused extends Error {}
const local = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Keeps a sentence somebody typed. The words, their date and their session come from the record, never from the caller.
export function keep(words, { about, until, everywhere = false, cwd = process.cwd() }) {
  const from = typedBy(said(), words);
  if (!from) throw new Refused(`That was never typed. Quote it exactly; "says-who said WORD" finds it.`);
  if (from.pasted) throw new Refused(`That was in something they pasted or quoted back on ${day(from.t)}, so it may be somebody else's.`);
  if (!about) throw new Refused('What was it about? --about "…"');
  const full = sentence(from.text, words), stop = ending(from.text === full ? full : `${full} ${from.text.match(/[^.!?\n]*\b(?:rule|universal|permanent)\b[^.!?\n]*/i)?.[0] || ''}`);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(until) && until, last = stop && local(new Date(Date.parse(from.t) + stop.days * 864e5));
  const own = stop ? ` They said “${stop.words}”.` : '';
  if (!until) throw new Refused(`Until when? --until session, --until 2027-01-15, --until "their words for what ends it", or --until open.${own}`);
  if (until === 'open' && stop) throw new Refused(`They didn't leave it open.${own}`);
  if (date && stop && date > last) throw new Refused(`That is longer than they said.${own} ${last} is the latest it can run to.`);
  if (!date && !/^(?:session|open)$/.test(until) && !typedBy([from], until)) throw new Refused(`They didn't say “${until}” there. An end that isn't a date has to be in their words.${own}`);
  if (everywhere && !isWide(full)) throw new Refused(`They didn't say it holds everywhere: “${full}” Without --everywhere it holds for this project.`);
  const row = {
    id: createHash('sha256').update(from.t + full).digest('hex').slice(0, 6), t: from.t, words: full, about,
    until: date ? 'date' : until, ...(date ? { date } : {}), where: everywhere ? 'everywhere' : real(cwd), session: from.s,
  };
  add('kept.jsonl', [row]);
  return row;
}

export const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const ends = (r) => ({ date: `until ${day(`${r.date}T12:00:00`)}`, session: 'this session only', open: 'no end given' }[r.until] || `until “${r.until}”`);
export const line = (r) => `“${r.words}” Typed ${day(r.t)}, about ${r.about}; ${r.where === 'everywhere' ? 'every project' : 'this project'}, ${ends(r)}. [${r.id}]`;
