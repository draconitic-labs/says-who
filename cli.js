#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gather, homes, logOf, rulebooks, typedEver } from './lib/find.js';
import { Refused, catchUp, day, dir, end, keep, kept, line, said, say, started } from './lib/store.js';
import { needle, skim, trace } from './lib/trail.js';
import { check, flat, nearest } from './lib/words.js';

const [verb = 'check', ...args] = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const flag = (name) => { const i = args.indexOf(name); return i >= 0 && !!args.splice(i, 1); };
const tty = process.stdout.isTTY, paint = (n) => (s) => (tty ? `\x1b[${n}m${s}\x1b[0m` : s);
const bold = paint(1), dim = paint(2), red = paint(31), green = paint(32);
const short = (p) => p.replace(homedir(), '~');
const cut = (s, n = 200) => { s = s.replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
const when = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const tick = (n, b) => process.stderr.isTTY && process.stderr.write(`\r${n} logs, ${(b / 1e9).toFixed(1)} GB\x1b[K`);
const wipe = () => process.stderr.isTTY && process.stderr.write('\r\x1b[K');

const HELP = `says-who                       lines in your instruction files that speak for you without your words
says-who check FILE...         the same for these files
says-who trail "some phrase"   where a phrase started and everywhere it went (--since YYYY-MM-DD)
says-who said WORD...          what you typed that has these words

says-who on                    record what you type, and check what agents write in your name
says-who off                   take that out again
says-who keep "your words" --about "..." --until session|DATE|"event"|open [--everywhere]
says-who kept                  what still holds here
says-who over ID               it has ended`;

// What was typed: the record if there is one, brought up to this minute, or else the agents' own logs.
const session = process.env.CLAUDE_CODE_SESSION_ID || process.env.CODEX_THREAD_ID;
async function record() {
  if (started()) { if (session) await catchUp(logOf(session)); return said(); }
  const rows = await typedEver(tick);
  wipe();
  return rows;
}

const run = {
  async check() {
    const files = args.length ? args.map((path) => ({ path, text: readFileSync(path, 'utf8') })) : rulebooks(homes(), process.cwd(), true);
    const rec = await record();
    let n = 0;
    for (const f of files) {
      const found = check(f.text, rec, { path: f.path });
      if (!found.length) continue;
      n += found.length;
      console.log(`\n${bold(short(f.path))}`);
      for (const x of found) {
        console.log(`  ${dim(`${x.line}`.padStart(3))}  ${cut(x.text)}${x.under ? dim(`  (under “${cut(x.under, 60)}”)`) : ''}`);
        for (const q of x.quoted) console.log(`       ${red(q.pasted ? `you pasted this on ${day(q.pasted)}:` : 'you never typed this:')} “${cut(q.words, 120)}”`);
        const near = nearest(x.text, rec);
        if (near) console.log(`       ${dim(`perhaps, ${when(near.said.t)}:`)} ${cut(near.text, 160)}`);
      }
    }
    const first = rec.find((r) => !r.pasted);
    console.log(`\n${n ? `${n} line${n === 1 ? ' speaks' : 's speak'} for you without your words` : 'Nothing speaks for you without your words'}, in ${files.length} file${files.length === 1 ? '' : 's'}. ${first ? `Your record goes back to ${day(first.t)}.` : 'No record of what you typed was found.'}`);
    process.exitCode = n ? 1 : 0;
  },

  async trail() {
    const since = option('--since');
    if (!args.length) return console.log(HELP);
    const { all } = await gather(skim(args), needle(args), tick);
    wipe();
    life(trace(all.filter((e) => !since || e.t >= new Date(since).toISOString()), args));
  },

  async said() {
    if (!args.length) return console.log(HELP);
    const want = args.map(flat), rows = (await record()).filter((r) => !r.pasted && want.every((w) => flat(r.text).includes(w)));
    for (const r of rows) {
      const parts = r.text.split(/(?<=[.!?])\s+|\n+/), at = parts.findIndex((p) => want.some((w) => flat(p).includes(w)));
      console.log(`${dim(`${when(r.t)}  ${short(r.cwd || '')}`)}${r.asked ? dim(`  asked “${cut(r.asked, 100)}”`) : ''}\n  ${cut(parts.slice(Math.max(0, at - 1), at + 2).join(' '), 600)}\n`);
    }
    if (!rows.length) console.log('Not in the record of what was typed.');
  },

  async keep() {
    await record();
    const o = { about: option('--about'), until: option('--until'), everywhere: flag('--everywhere') };
    console.log(`Kept: ${line(keep(args.join(' '), o))}`);
  },
  kept() { console.log(kept({ cwd: process.cwd(), session }).map(line).join('\n') || 'Nothing is kept for this project.'); },
  over() { const r = end(args[0]); console.log(r ? `Over: “${r.words}”` : 'No such line.'); },

  async on() {
    const project = flag('--project'), list = places(project), codex = list.length > 1;
    say(await typedEver(tick));
    wipe();
    for (const [file, events] of list) {
      const conf = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, others = without(conf.hooks);
      // The first time, the old file stays beside the new one.
      if (existsSync(file) && same(others, conf.hooks)) copyFileSync(file, `${file}.before-says-who`);
      conf.hooks = others;
      for (const [event, matcher] of events) (conf.hooks[event] ??= []).push({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command: `"${process.execPath}" "${HOOK}"`, timeout: 30 }] });
      save(file, conf);
      console.log(`On in ${short(file)}`);
    }
    console.log(`${said().filter((r) => !r.pasted).length} messages of yours are in ${short(dir())}, on this computer only.\nOpen Claude Code sessions pick this up by themselves.${codex ? ' Codex asks you to approve it.' : ''}`);
  },
  off() {
    for (const [file] of places(flag('--project'))) {
      if (!existsSync(file)) continue;
      const conf = JSON.parse(readFileSync(file, 'utf8')), others = without(conf.hooks);
      if (same(others, conf.hooks)) continue;
      conf.hooks = others;
      if (!Object.keys(conf.hooks).length) delete conf.hooks;
      save(file, conf);
      console.log(`Off in ${short(file)}`);
    }
  },
  help() { console.log(HELP); },
};

const HOOK = join(dirname(fileURLToPath(import.meta.url)), 'hook.js');
const WATCH = 'Write|Edit|MultiEdit|Bash|apply_patch|Agent|Task|SendMessage';

function places(project) {
  const { claude, codex } = homes();
  const events = [['PreToolUse', WATCH], ['SessionStart'], ['SubagentStart'], ['Stop']];
  const list = [[project ? '.claude/settings.local.json' : join(claude, 'settings.json'), events]];
  if (!project && existsSync(codex)) list.push([join(codex, 'hooks.json'), events]);
  return list;
}
const ours = (h) => h.command?.includes(HOOK) || /says-who[^"]*hook\.js/.test(h.command || '');
const same = (a, b = {}) => JSON.stringify(a) === JSON.stringify(b);
const without = (hooks = {}) => Object.fromEntries(Object.entries(hooks)
  .map(([k, v]) => [k, v.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length)])
  .filter(([, v]) => v.length));
function save(file, conf) {
  const at = existsSync(file) ? realpathSync(file) : file;
  mkdirSync(dirname(at), { recursive: true });
  writeFileSync(`${at}.new`, `${JSON.stringify(conf, null, 2)}\n`);
  renameSync(`${at}.new`, at);
}

const DID = { told: 'told', got: 'was told', wrote: 'wrote it in', said: 'said', read: 'read', loaded: 'loaded', summary: 'carried it over in a summary', script: 'a script sent it', did: 'used it' };

function life(r) {
  if (!r.hits.length) return console.log('Nobody has said that, in any log on this computer.');
  const [f] = r.hits, mine = r.yours[0];
  console.log(`\n${bold(`“${r.phrases.join('” / “')}”`)}\n`);
  console.log(`First said by   ${f.kind === 'you' ? green('you') : red(f.agent)}, ${when(f.t)}`);
  console.log(`By you          ${mine ? `${r.yours.length} time${r.yours.length === 1 ? '' : 's'}, first ${when(mine.t)}` : red('never')}`);
  console.log(`Reached         ${r.carriers} agent${r.carriers === 1 ? '' : 's'}`);
  if (r.files.length) console.log(`Written into    ${r.files.map(short).join('\n                ')}`);
  const once = new Set();
  console.log('');
  for (const h of r.hits) {
    if (/read|loaded|summary|got|did/.test(h.kind)) { const k = h.id + h.kind; if (once.has(k)) continue; once.add(k); }
    const who = h.kind === 'you' ? green('you') : h.kind === 'pasted' ? 'you, pasting' : `${h.agent} ${DID[h.kind]}${h.kind === 'told' ? ` ${h.to || 'another agent'}` : ''}${h.kind === 'wrote' ? ` ${short(h.path)}` : ''}`;
    console.log(`${dim(when(h.t).padEnd(17))} ${who}\n${' '.repeat(18)}${dim(cut(h.text, 150))}`);
  }
}

const name = { '--help': 'help', '-h': 'help' }[verb] || verb;
if (!run[name]) { console.log(HELP); process.exitCode = 2; } else {
  try { await run[name](); } catch (e) { if (!(e instanceof Refused)) throw e; console.error(e.message); process.exitCode = 1; }
}
