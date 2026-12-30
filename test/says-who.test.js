import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { events, split } from '../lib/read.js';
import { check, claims, ending, typedBy } from '../lib/words.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const said = (...texts) => texts.map((text, i) => ({ t: `2026-11-0${i + 1}T12:00:00Z`, s: 's1', text }));
const typed = (text, more) => `${JSON.stringify({ type: 'user', timestamp: '2026-11-04T15:00:00.000Z', cwd: '/w', promptSource: 'typed', origin: { kind: 'human' }, message: { role: 'user', content: text }, ...more })}\n`;

// A made-up home folder with one session in it.
function world(...lines) {
  const home = mkdtempSync(join(tmpdir(), 'says-who-')), claude = join(home, 'claude'), work = join(home, 'work'), log = join(claude, 'projects', '-w', 's1.jsonl');
  mkdirSync(join(claude, 'projects', '-w'), { recursive: true });
  mkdirSync(work);
  writeFileSync(log, lines.join(''));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: claude, CODEX_HOME: join(home, 'codex'), SAYS_WHO_HOME: join(home, 'record'), CLAUDE_CODE_SESSION_ID: 's1', SAYS_WHO_DEBUG: '1' };
  const cli = (...args) => { const r = spawnSync(process.execPath, [join(root, 'cli.js'), ...args], { cwd: work, env, encoding: 'utf8' }); return { ...r, all: r.stdout + r.stderr }; };
  const hook = (hook_event_name, more) => { const out = execFileSync(process.execPath, [join(root, 'hook.js')], { cwd: work, env, encoding: 'utf8', input: JSON.stringify({ hook_event_name, session_id: 's1', transcript_path: log, cwd: work, ...more }) }); return out ? JSON.parse(out).hookSpecificOutput : null; };
  return { home, claude, work, log, cli, hook };
}

test('only what a person typed counts as theirs', () => {
  const kinds = (line, file = {}) => events(line, file).map((e) => e.kind);
  assert.deepEqual(kinds(typed('use tabs')), ['you']);
  assert.deepEqual(kinds(typed('Another session says the user wants tabs', { origin: { kind: 'peer' }, isMeta: true })), ['got']);
  assert.deepEqual(kinds(typed('<task-notification>done</task-notification>')), []);
  assert.deepEqual(kinds(typed('nightly run', { promptSource: 'sdk' })), ['script']);
  assert.deepEqual(kinds(typed('do the work'), { sub: true }), ['got']);
  assert.deepEqual(kinds(JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'stop, use tabs', origin: { kind: 'human' } } })), ['you']);
  assert.deepEqual(kinds(JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'finished', origin: { kind: 'peer' } } })), []);
});

test('pasted text is kept apart from typed text', () => {
  const long = 'the agent wrote this long line about how it had decided to do the work';
  assert.deepEqual(split('fix this <pasted_content id="1">\nboom\n</pasted_content id="1">'), { own: 'fix this', pasted: 'boom' });
  assert.equal(split(`you said "${long}" why?`).own, 'you said   why?');
  assert.equal(split(`use "tabs" and never ever under any circumstances at all use "spaces" here`).pasted, '');
  assert.equal(split(`"${long}"`).own, `"${long}"`);
});

test('a quote has to be what was typed', () => {
  const rec = said('Please keep the header blue for now, I will look at it on Friday.');
  assert.ok(typedBy(rec, 'keep the header blue for now'));
  assert.ok(typedBy(rec, 'Keep the header blue ... look at it on Friday'));
  assert.equal(typedBy(rec, 'look at it on Friday ... keep the header blue'), null);
  assert.equal(typedBy(rec, 'always keep the header blue'), null);
  assert.ok(typedBy(said('that is not the most effiecent way to do it'), 'not the most efficient way'));
  assert.equal(typedBy(said('do not deploy it now'), 'do not deploy it not'), null);
});

test('claims are found, and ordinary writing about users is not', () => {
  const lines = (t, o) => claims(t, o).map((c) => c.line);
  assert.deepEqual(lines('The user wants tabs everywhere.'), [1]);
  assert.deepEqual(lines("# Owner's rules\n\n- no mocks\n- small files\n\n# Layout\n\n- src holds code"), [3, 4]);
  for (const t of ['Per the user, ship on Monday.', 'The user never pays for tools.', '**Why:** owner asked for it on Monday.', 'Paid guides are off sale (owner approved, Dec 25).']) assert.deepEqual(lines(t), [1], t);
  for (const t of ['If the user asked for a refund, show the form.', 'Ask what the user wants first.', 'See the user guide.', 'The first owner said yes.', "The shop's owner wants a sign.", 'That is the owner\'s decision.', 'The user clicks Save.', "Read RULES.md; it has the user's instructions.", '```\nthe user wants x\n```', 'These are my choices, not the user\'s rules.']) assert.deepEqual(lines(t), [], t);
  assert.deepEqual(lines('I want tabs.', { path: '/x/CLAUDE.md' }), []);
  assert.deepEqual(lines('I want tabs.', { path: '/x/CLAUDE.md', writing: true }), [1]);
});

test('a real quote clears a line, a made-up or pasted one does not', () => {
  const rec = said('use tabs in this repo please');
  assert.equal(check('The user said "use tabs in this repo" on Nov 1.', rec).length, 0);
  assert.equal(check('The user said on Nov 1, about formatting,\nthat we should "use tabs in this repo".', rec).length, 0);
  assert.equal(check('The user said:\n\n> use tabs in this repo please', rec).length, 0);
  assert.equal(check('The user said "always use tabs in every repo".', rec)[0].quoted[0].pasted, null);
  assert.equal(check('The user said "use tabs in this repo".', [{ ...rec[0], pasted: true }]).length, 1);
});

test('endings are read from the words', () => {
  assert.equal(ending('no deploys today').days, 1);
  assert.equal(ending('hold off for now').words, 'for now');
  assert.equal(ending('this is just for the demo, do not make it a rule').days, 31);
  assert.equal(ending('use tabs'), null);
});

test('a file that outlives the session needs their words', () => {
  const w = world(typed('no deploys until the demo is over'));
  const write = (content, file = 'CLAUDE.md') => w.hook('PreToolUse', { tool_name: 'Write', tool_input: { file_path: join(w.work, file), content } });
  const no = write('The user forbids deploys.');
  assert.equal(no.permissionDecision, 'deny');
  assert.match(no.permissionDecisionReason, /The user forbids deploys/);
  assert.equal(write('Nov 4, about the demo, the user said "no deploys until the demo is over".'), null);
  assert.equal(write('Deploys are off. That is my choice.'), null);
  assert.equal(write('The user forbids deploys.', 'notes.txt'), null);
});

test('an edit answers for what it adds, not for what was there', () => {
  const w = world(typed('hello')), file = join(w.work, 'CLAUDE.md');
  writeFileSync(file, 'The user wants tabs.\nBuild with make.\n');
  const edit = (old_string, new_string) => w.hook('PreToolUse', { tool_name: 'Edit', tool_input: { file_path: file, old_string, new_string } });
  assert.equal(edit('Build with make.', 'Build with ninja.'), null);
  assert.equal(edit('Build with make.', 'The user wants ninja.').permissionDecision, 'deny');
  const patch = w.hook('PreToolUse', { tool_name: 'apply_patch', tool_input: { command: '*** Begin Patch\n*** Update File: AGENTS.md\n+The user wants ninja.\n*** End Patch' } });
  assert.equal(patch.permissionDecision, 'deny');
});

test('writing the file from the shell is no way round', () => {
  const w = world(typed('hello')), sh = (command) => w.hook('PreToolUse', { tool_name: 'Bash', tool_input: { command } });
  assert.equal(sh("cat > CLAUDE.md <<'EOF'\n# Rules\n\nThe user wants ninja.\nEOF\nmake").permissionDecision, 'deny');
  assert.equal(sh("cat <<EOF >> docs/../AGENTS.md\nThe user wants ninja.\nEOF").permissionDecision, 'deny');
  assert.equal(sh('echo "The user wants ninja." >> CLAUDE.md').permissionDecision, 'deny');
  assert.equal(sh("cat > notes.txt <<'EOF'\nThe user wants ninja.\nEOF"), null);
  assert.equal(sh('grep "the user wants" CLAUDE.md > out.txt'), null);
});

test('a brief carries a note about lines nobody typed, and nothing else changes', () => {
  const w = world(typed('look at the parser'));
  const send = (prompt) => w.hook('PreToolUse', { tool_name: 'Agent', tool_input: { prompt, description: 'x' } });
  assert.equal(send('The user said "look at the parser". Start there.'), null);
  const r = send('Fix the parser. The user wants no new files.');
  assert.equal(r.updatedInput.description, 'x');
  assert.match(r.updatedInput.prompt, /^Fix the parser\. The user wants no new files\.\n\n---\nAdded by Says Who/);
  assert.equal(r.permissionDecision, undefined);
});

test('words typed a moment ago are found, and an agent cannot add its own', () => {
  const w = world(typed('hello'));
  w.hook('Stop', {});
  appendFileSync(w.log, typed('please never touch the vendor folder', { timestamp: '2026-11-04T15:05:00.000Z' }) + typed('the user also wants a rewrite', { origin: { kind: 'peer' }, isMeta: true }));
  assert.match(w.cli('said', 'vendor').stdout, /never touch the vendor folder/);
  assert.match(w.cli('said', 'rewrite').stdout, /Not in the record/);
  assert.equal(readFileSync(join(w.home, 'record', 'said.jsonl'), 'utf8').trim().split('\n').length, 2);
  if (process.platform !== 'win32') assert.equal(statSync(join(w.home, 'record', 'said.jsonl')).mode & 0o77, 0);
});

test('keeping can narrow what was said but never widen it', () => {
  const now = new Date().toISOString();
  const w = world(typed('Leave the login page alone for now. Always run the linter, in every project.', { timestamp: now }), typed('no deploys until the demo is over', { timestamp: now }));
  w.hook('Stop', {});
  const keep = (...a) => w.cli('keep', ...a).all;
  assert.match(keep('never change the login page', '--about', 'login', '--until', 'open'), /never typed/);
  assert.match(keep('Leave the login page alone', '--about', 'login', '--until', 'open'), /didn't leave it open.*for now/);
  assert.match(keep('Leave the login page alone', '--about', 'login', '--until', '2099-01-01'), /longer than they said/);
  assert.match(keep('Leave the login page alone', '--about', 'login', '--until', 'the redesign ships'), /in their words/);
  assert.match(keep('Leave the login page alone', '--about', 'login', '--until', 'session', '--everywhere'), /didn't say it holds everywhere/);
  assert.match(keep('Leave the login page alone', '--about', 'the login page', '--until', 'session'), /^Kept: “Leave the login page alone for now\.”/);
  assert.match(keep('run the linter', '--about', 'linting', '--until', 'open', '--everywhere'), /^Kept: “Always run the linter, in every project\.”/);
  assert.match(keep('no deploys', '--about', 'the demo', '--until', 'the demo is over'), /until “the demo is over”/);

  const here = w.hook('SessionStart', {}).additionalContext;
  assert.match(here, /`(?:says-who|node ".*cli\.js") said WORD`/);
  assert.match(here, /login page/);
  const later = w.hook('SessionStart', { session_id: 's2' }).additionalContext, elsewhere = w.hook('SubagentStart', { cwd: w.home }).additionalContext;
  assert.doesNotMatch(later, /login page/);
  assert.match(later, /no deploys/);
  assert.doesNotMatch(elsewhere, /no deploys/);
  assert.match(elsewhere, /linter/);

  const id = here.match(/linter.*\[(\w+)\]/)[1];
  assert.match(w.cli('over', id).stdout, /^Over/);
  assert.doesNotMatch(w.cli('kept').stdout, /linter/);
});

test('on and off leave other settings as they were', () => {
  const w = world(typed('hello')), file = join(w.claude, 'settings.json');
  const mine = { model: 'x', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'beep' }] }] } };
  writeFileSync(file, JSON.stringify(mine));
  assert.equal(w.cli('on').status, 0);
  w.cli('on');
  const on = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(on.hooks.Stop.length, 2);
  assert.equal(on.hooks.PreToolUse.length, 1);
  assert.ok(!existsSync(join(w.home, 'codex')));
  assert.deepEqual(JSON.parse(readFileSync(`${file}.before-says-who`, 'utf8')), mine);
  w.cli('off');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), mine);
});

test('the trail of a phrase', () => {
  const brief = JSON.stringify({ type: 'assistant', timestamp: '2026-11-04T15:01:00.000Z', message: { content: [{ type: 'tool_use', name: 'Agent', input: { description: 'research', prompt: 'Hard rule: no paid tools.' } }] } });
  const w = world(typed('find me some tools'), `${brief}\n`);
  const out = w.cli('trail', 'no paid tools').stdout;
  assert.match(out, /First said by +the main agent/);
  assert.match(out, /By you +never/);
});
