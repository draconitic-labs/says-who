// Where the logs and the instruction files live on this computer.
import { createReadStream, existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { NOT_TYPED, TYPED, eachLine, events } from './read.js';
import { flat } from './words.js';

const home = homedir();
export const homes = () => ({ claude: process.env.CLAUDE_CONFIG_DIR || join(home, '.claude'), codex: process.env.CODEX_HOME || join(home, '.codex') });

function* walk(dir, want) {
  let list = [];
  try { list = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const d of list) {
    const p = join(dir, d.name);
    if (d.isDirectory()) yield* walk(p, want);
    else if (want.test(d.name)) yield p;
  }
}

const json = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return {}; } };

export function* logs({ claude, codex }) {
  yield* walk(join(claude, 'projects'), /\.jsonl$/);
  for (const dir of ['sessions', 'archived_sessions']) yield* walk(join(codex, dir), /^rollout-.*\.jsonl$/);
}

// Whose log it is.
async function owner(path) {
  const name = basename(path, '.jsonl');
  if (!name.startsWith('rollout-')) {
    const [main, sub] = path.split(/[\\/]subagents[\\/]/), meta = sub ? json(path.replace(/\.jsonl$/, '.meta.json')) : {};
    return { id: name, sub: !!sub, session: basename(main, '.jsonl'), agent: sub ? meta.description || 'a subagent' : 'the main agent' };
  }
  let head = '';
  for await (const chunk of createReadStream(path, { end: 4000 })) head += chunk.toString('utf8');
  const sub = /"thread_source":"subagent"|"source":\{"subagent"/.test(head), id = name.slice(-36);
  return { id, sub, cwd: head.match(/"cwd":"([^"]+)"/)?.[1], script: /"source":"exec"/.test(head), session: head.match(/"parent_thread_id":"([^"]+)"/)?.[1] || id, agent: sub ? head.match(/"agent_nickname":"([^"]+)"/)?.[1] || 'a subagent' : 'the main agent' };
}

// The log of one session, by its id.
export function logOf(id) {
  for (const path of logs(homes())) if (basename(path, '.jsonl').endsWith(id)) return path;
  return null;
}

async function readLog(path, needle, keep, start = 0) {
  const found = [], who = await owner(path);
  const seen = await eachLine(createReadStream(path, { start, highWaterMark: 1 << 22 }), new RegExp(needle), (line) => {
    if (keep && line.search(keep) < 0) return;
    for (const e of events(line, who)) if (!keep || e.text.search(keep) >= 0) found.push(e);
  });
  return { found, end: start + seen };
}

const row = (e) => ({ t: e.t, s: e.session, cwd: e.cwd, text: e.text, ...(e.kind === 'pasted' ? { pasted: true } : {}), ...(e.asked ? { asked: e.asked } : {}) });
const typedRows = (all) => all.filter((e) => e.kind === 'you' || e.kind === 'pasted').map(row).sort((a, b) => (a.t < b.t ? -1 : 1));

// What was typed in one session, from byte `start` of its log on.
export async function typedIn(path, start) {
  const { found, end } = await readLog(path, TYPED, null, start);
  return { rows: typedRows(found), end };
}

// Everything ever typed on this computer, as far as the logs go back.
export async function typedEver(tick) {
  const rows = typedRows((await gather(TYPED, null, tick)).all), key = (s) => flat(s.replace(/\[Pasted text[^\]]*\]/g, ' ')).slice(0, 200);
  const known = new Set(rows.map((r) => key(r.text)));
  return [...prompts(homes()).filter((r) => !known.has(key(r.text))), ...rows].sort((a, b) => (a.t < b.t ? -1 : 1));
}

// The files agents start from in one folder, and their own notes if asked for.
export function rulebooks({ claude, codex }, cwd, notes) {
  const out = [join(claude, 'CLAUDE.md'), join(codex, 'AGENTS.md'), ...walk(join(claude, 'rules'), /\.md$/)];
  let projects = [];
  if (notes) try { projects = readdirSync(join(claude, 'projects')); } catch { /* none yet */ }
  for (const p of projects) out.push(...[...walk(join(claude, 'projects', p, 'memory'), /\.md$/)].filter((f) => basename(f) !== 'MEMORY.md'));
  for (let d = resolve(cwd); ; d = dirname(d)) {
    for (const f of ['CLAUDE.md', 'CLAUDE.local.md', 'AGENTS.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursorrules']) out.push(join(d, f));
    for (const r of ['.claude/rules', '.cursor/rules']) out.push(...walk(join(d, r), /\.mdc?$/));
    if (d === dirname(d)) break;
  }
  return [...new Set(out)].filter((f) => existsSync(f)).map((path) => ({ path, text: readFileSync(path, 'utf8') }));
}

// Both programs also keep a plain list of prompts, which outlives the logs.
function prompts({ claude, codex }) {
  const read = (dir, turn) => {
    let text = '';
    try { text = readFileSync(join(dir, 'history.jsonl'), 'utf8'); } catch { return []; }
    return text.split('\n').flatMap((l) => { try { return [turn(JSON.parse(l))]; } catch { return []; } });
  };
  return [
    ...read(claude, (d) => ({ t: new Date(d.timestamp).toISOString(), s: d.sessionId, cwd: d.project, text: d.display })),
    ...read(codex, (d) => ({ t: new Date(d.ts * 1000).toISOString(), s: d.session_id, text: d.text })),
  ].filter((r) => r.text && !NOT_TYPED.test(r.text) && !/^(?:!|\/\w[\w:-]*(?:\s|$))/.test(r.text));
}

// Reads every log, on several threads when there is a lot of it.
export async function gather(needle, keep = null, tick = () => {}) {
  const list = [...logs(homes())].map((path) => ({ path, size: statSync(path).size })).sort((a, b) => b.size - a.size);
  const total = list.reduce((n, f) => n + f.size, 0), hands = Math.max(1, Math.min(8, availableParallelism() >> 1, Math.ceil(total / 5e8)));
  const shares = Array.from({ length: hands }, () => ({ size: 0, files: [] }));
  for (const f of list) { const s = shares.reduce((a, b) => (b.size < a.size ? b : a)); s.files.push(f); s.size += f.size; }
  const all = [];
  let done = 0, bytes = 0;
  await Promise.all(shares.map(({ files }) => new Promise((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { files, needle, keep } });
    w.on('message', (m) => { for (const e of m.events) all.push(e); tick(++done, (bytes += m.size)); });
    w.on('error', fail).on('exit', ok);
  })));
  return { all, logs: done, bytes };
}

if (!isMainThread && workerData?.files) for (const { path, size } of workerData.files) {
  parentPort.postMessage({ size, events: (await readLog(path, workerData.needle, workerData.keep)).found });
}
