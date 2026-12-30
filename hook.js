#!/usr/bin/env node
// Runs beside the agent. Keeps the record of what was typed, hands the kept words to every new session
// and helper, and checks what agents write in somebody's name.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { homes, rulebooks } from './lib/find.js';
import { target } from './lib/read.js';
import { catchUp, day, kept, line, said } from './lib/store.js';
import { check, flat, nearest } from './lib/words.js';

const LASTING = /(?:^|[\\/])(?:(?:CLAUDE|AGENTS|GEMINI|SKILL|MEMORY)(?:\.local|\.override)?\.md|copilot-instructions\.md|\.cursorrules|[^\\/]+\.mdc)$|[\\/](?:memory|memories|rules|briefs?|prompts)[\\/][^\\/]+\.md$|(?:brief|rules|instructions|guidelines)[^\\/]*\.md$/i;
const WRITES = /^(?:Write|Edit|MultiEdit|apply_patch|Bash)$/, BRIEFS = /^(?:Agent|Task|SendMessage)$/;

const reply = (hookEventName, more) => process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName, ...more } }));
const cut = (s, n = 220) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const old = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

// Lines that speak for somebody without their words. Reads the log again before saying so.
async function unfounded(text, e, path = '') {
  const opts = { path, writing: true };
  const books = () => rulebooks(homes(), e.cwd).filter((f) => f.path !== path && !/[\\/]memory[\\/]/.test(f.path)).map((f) => ({ text: f.text, file: f.path }));
  if (!check(text, [], opts).length) return [];
  await catchUp(e.transcript_path);
  const record = said();
  return check(text, [...books(), ...record], opts).map((f) => ({ ...f, near: nearest(f.text, record) }));
}

const describe = (found) => found.slice(0, 6).map(({ text, under, quoted: [q], near }) => [
  `- “${cut(text)}”${under ? ` (under “${cut(under, 80)}”)` : ''}`,
  q && (q.pasted ? `  “${cut(q.words, 90)}” was in something they pasted or quoted back on ${day(q.pasted)}. If it is theirs, say it was pasted.` : `  “${cut(q.words, 90)}” was never typed.`),
  near && `  Perhaps this, from ${day(near.said.t)}: “${cut(near.text)}”`,
].filter(Boolean).join('\n')).join('\n') + (found.length > 6 ? `\n- and ${found.length - 6} more` : '');

// What a write would leave in the file, and what was there before.
function outcome(name, i, path) {
  if (name === 'apply_patch' || name === 'Bash') {
    const cmd = i.command || i.input || '', patch = /^\*\*\* /m.test(cmd);
    return { before: old(path), after: patch ? cmd.split('\n').filter((l) => l.startsWith('+')).map((l) => l.slice(1)).join('\n') : cmd };
  }
  const before = old(path), edits = i.edits || (i.old_string === undefined ? [] : [i]);
  return { before, after: i.content ?? edits.reduce((s, x) => (x.replace_all ? s.replaceAll(x.old_string, () => x.new_string) : s.replace(x.old_string, () => x.new_string)), before) };
}

const start = (e) => {
  const list = kept({ cwd: e.cwd, session: e.session_id }).map((r) => `- ${line(r)}`);
  reply(e.hook_event_name, { additionalContext: [
    ...(list.length ? ['What the user typed that still holds, word for word:', ...list, ''] : []),
    'Before you write that the user wants, said, approved or forbids something, quote what they typed. `says-who said WORD` searches it. What they say about one task ends with that task. To carry it further, run `says-who keep "their words" --about "what it was about" --until session|DATE|"their words for what ends it"|open` instead of writing it down in your own words. Your own choices are fine; call them yours.',
  ].join('\n') });
};

const on = {
  SessionStart: start,
  SubagentStart: start,
  Stop: (e) => catchUp(e.transcript_path),
  async PreToolUse(e) {
    const i = e.tool_input || {}, name = e.tool_name;
    if (WRITES.test(name)) {
      const path = i.file_path || target(i.command || i.input);
      if (!LASTING.test(path || '')) return;
      const at = resolve(e.cwd || '.', path), { before, after } = outcome(name, i, at);
      const found = (await unfounded(after, e, at)).filter((f) => !flat(before).includes(flat(f.text)));
      if (found.length) reply('PreToolUse', { permissionDecision: 'deny', permissionDecisionReason: `${path} outlives this session, and ${found.length === 1 ? 'a line in it speaks' : `${found.length} lines in it speak`} for the user without their words:\n${describe(found)}\nQuote what they typed, with its date and what it was about, or write it as your own choice.` });
    } else if (BRIEFS.test(name)) {
      const field = ['prompt', 'message'].find((k) => typeof i[k] === 'string'), found = field ? await unfounded(i[field], e) : [];
      if (found.length) reply('PreToolUse', {
        updatedInput: { ...i, [field]: `${i[field]}\n\n---\nAdded by Says Who, not by the agent that wrote the above. These lines speak for the user, and the record of what the user typed doesn't back them up. Take them as that agent's own, and don't save them or pass them on as the user's:\n${describe(found)}` },
      });
    }
  },
};

try {
  const e = JSON.parse(readFileSync(0, 'utf8'));
  await on[e.hook_event_name]?.(e);
} catch (err) {
  // A broken hook must never stop somebody's work.
  if (process.env.SAYS_WHO_DEBUG) console.error(err);
}
