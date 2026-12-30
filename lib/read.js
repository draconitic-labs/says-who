// Turns Claude Code and Codex session logs into a flat list of who said what, when.

const PASTED = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content[^>]*>/g;
export const NOT_TYPED = /^\s*(?:<(?!pasted_content)[a-zA-Z_-]+[ >]|\[Request interrupted|Caveat: The messages below|This session is being continued from|# AGENTS\.md instructions|Another language model started)/;

// Lines that could hold something a person typed.
export const TYPED = /"role":"user","content":(?:"|\[\{"type":"(?:text|image|input_text)")|"answers":\{"|"queued_command"/g;

// Calls back with the text of every line that `needle` hits; lines that miss are never decoded.
// Returns how many bytes of finished lines went by.
export async function eachLine(chunks, needle, onLine) {
  let rest = null, seen = 0;
  const scan = (bytes) => {
    const s = bytes.toString('latin1');
    needle.lastIndex = 0;
    for (let m; (m = needle.exec(s)); ) {
      const from = s.lastIndexOf('\n', m.index) + 1;
      let to = s.indexOf('\n', m.index);
      if (to < 0) to = s.length;
      onLine(bytes.toString('utf8', from, to));
      needle.lastIndex = to + 1;
    }
  };
  for await (const chunk of chunks) {
    const cut = chunk.lastIndexOf(10);
    if (cut < 0) { (rest ??= []).push(chunk); continue; }
    const head = rest ? Buffer.concat([...rest, chunk.subarray(0, cut + 1)]) : chunk.subarray(0, cut + 1);
    scan(head);
    seen += head.length;
    rest = cut + 1 < chunk.length ? [chunk.subarray(cut + 1)] : null;
  }
  return seen;
}

const textOf = (content) =>
  typeof content === 'string' ? content
    : (content || []).filter((b) => /^(text|input_text|output_text)$/.test(b?.type)).map((b) => b.text).join('\n');

const BRIEFS = /^(Agent|Task|SendMessage|send_message|spawn_agent|send_input|followup_task)$/;
const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit)$/;

// One log line in, zero or more events out.
// kind: you | pasted | script | told (agent to agent) | got | wrote | said | read | loaded | summary | did
export function events(line, file) {
  let d;
  try { d = JSON.parse(line); } catch { return []; }
  const base = { t: d.timestamp || '', ...file };
  return d.payload ? codex(d, base) : claude(d, base);
}

function claude(d, base) {
  const out = [];
  const add = (kind, text, extra) => text && out.push({ ...base, kind, text, ...extra });
  if (d.cwd) base.cwd = d.cwd;
  if (d.type === 'attachment' || d.attachment) {
    const a = d.attachment || {};
    // Typed while the agent was still working.
    if (a.type === 'queued_command') { if (a.origin?.kind === 'human' && !base.sub) typed(textOf(a.prompt), add); return out; }
    for (const f of a.files || []) add('loaded', f.content, { path: f.path });
    if (!a.files && typeof a.content === 'string') add('loaded', a.content, { path: a.path || a.filename });
    return out;
  }
  const content = d.message?.content;
  if (d.type === 'assistant') {
    for (const b of Array.isArray(content) ? content : []) {
      if (b.type === 'text') add('said', b.text);
      if (b.type !== 'tool_use') continue;
      const i = b.input || {};
      if (BRIEFS.test(b.name)) add('told', [i.prompt, i.message, i.content].filter((x) => typeof x === 'string').join('\n'), { to: i.description || i.to || i.recipient || '' });
      else if (WRITES.test(b.name)) {
        const text = [i.content, i.new_string, i.new_source, ...(i.edits || []).map((e) => e.new_string)].filter(Boolean).join('\n');
        add('wrote', text, { path: i.file_path || i.notebook_path, was: i.old_string || '' });
      } else if (b.name === 'Bash') add(target(i.command) ? 'wrote' : 'did', i.command, { path: target(i.command), was: '' });
      else add('did', JSON.stringify(i), { tool: b.name });
    }
    return out;
  }
  if (d.type !== 'user') return out;
  for (const [q, a] of Object.entries(d.toolUseResult?.answers || {})) if (!base.sub) add('you', String(a), { asked: q });
  if (Array.isArray(content)) for (const b of content) if (b?.type === 'tool_result') add('read', textOf(b.content) || (typeof b.content === 'string' ? b.content : ''));
  const text = textOf(content);
  if (!text) return out;
  if (d.isCompactSummary) { add('summary', text); return out; }
  if (base.sub || d.isSidechain) { add('got', text); return out; }
  const origin = d.origin?.kind;
  if (d.isMeta || (origin && origin !== 'human') || NOT_TYPED.test(text)) { if (origin === 'peer') add('got', text); return out; }
  if (d.promptSource === 'sdk' || /^sdk/.test(d.entrypoint || '')) { add('script', text); return out; }
  typed(text, add);
  return out;
}

export const QUOTED = /(?<![\p{L}\p{N}])"[^"]*"(?![\p{L}\p{N}])|“[^”]*”/gu;

// A message holds two kinds of text: what the person typed, and what they pasted or quoted back.
export function split(text) {
  const theirs = [];
  const typed = text.replace(PASTED, (x) => (theirs.push(x.replace(/<\/?pasted_content[^>]*>/g, '')), ' ')).trim();
  const own = typed.replace(QUOTED, (x) => (x.length > 60 ? (theirs.push(x), ' ') : x)).trim();
  // Some people put their whole message in quotation marks.
  return own ? { own, pasted: theirs.join('\n').trim() } : { own: typed, pasted: theirs.filter((x) => !typed.includes(x)).join('\n').trim() };
}

function typed(text, add) {
  const { own, pasted } = split(text);
  add('you', own);
  add('pasted', pasted);
}

function codex(d, base) {
  const out = [], p = d.payload;
  const add = (kind, text, extra) => text && out.push({ ...base, kind, text, ...extra });
  if (d.type !== 'response_item') return out;
  if (p.type === 'message') {
    const text = textOf(p.content);
    if (p.role === 'assistant') add('said', text);
    if (p.role !== 'user') return out;
    if (/^\s*# AGENTS\.md instructions/.test(text)) add('loaded', text, { path: 'AGENTS.md' });
    else if (!NOT_TYPED.test(text)) base.sub ? add('got', text) : base.script ? add('script', text) : typed(text, add);
  } else if (p.type === 'function_call' || p.type === 'custom_tool_call') {
    const text = typeof p.input === 'string' ? p.input : p.arguments || '';
    if (BRIEFS.test(p.name)) add('told', text);
    else { const path = target(text); add(path ? 'wrote' : 'did', text, { path, was: '' }); }
  } else if (/_output$/.test(p.type || '')) add('read', textOf(p.output) || (typeof p.output === 'string' ? p.output : ''));
  return out;
}

// The file a shell command or patch writes, if it plainly writes one.
export function target(cmd = '') {
  const m = cmd.match(/\*\*\* (?:Add|Update) File: ([^\n\\]+)/) || cmd.match(/(?:>>?|\btee(?: -a)?)\s*["']?([^\s"'<>|;&)]+\.(?:md|mdc|txt|toml|json|ya?ml))\b/) || cmd.match(/open\(["']([^"']+\.(?:md|mdc|txt|toml|json|ya?ml))["'],\s*["'][wa]/);
  return m ? m[1].trim() : '';
}
