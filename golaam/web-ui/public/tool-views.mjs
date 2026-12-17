// ─────────────────────────────────────────────────────────────────────────────
// A tool step, opened, as what it is (canvas "Golaam-Web, one look", board 15)
// ─────────────────────────────────────────────────────────────────────────────
// Opened, a step used to show its raw input and result for every tool alike:
// ARGUMENTS { "command": … } then RESULT. Now a command reads like a terminal,
// an edit shows its file and what changed, a new file its first lines, a read
// the file, a search the files it found. The raw input and result are still
// there, one click away under "Raw". Tools without a view here show them as before.
//
// sections/transcript.mjs builds the step; this adds its view when the step
// starts (drawToolView) and fills in the result when it ends (fillToolView).
// ─────────────────────────────────────────────────────────────────────────────

import { summarizeToolInput } from './chat-format.mjs';
import { mailStep } from './sections/mail-steps.mjs';
import { formStep } from './sections/form-fill.mjs';
import { madeStep } from './sections/made-document.mjs';

/** How many lines of output show before "Show all": the last ones, as a terminal would scroll. */
export const SHOWN_LINES = 14;

/** Which view a tool opens as, or null for the plain raw one. */
export function toolKind(name) {
  if (name === 'Bash' || name === 'PowerShell') return 'command';
  if (name === 'Edit' || name === 'MultiEdit') return 'edit';
  if (name === 'Write') return 'write';
  if (name === 'Read') return 'read';
  if (name === 'Glob' || name === 'Grep') return 'files';
  return null;
}

/** A home folder shortened to ~, on Windows, macOS and Linux; anything else unchanged. */
export function homeToTilde(path) {
  const text = String(path ?? '');
  return text
    .replace(/^[A-Za-z]:[\\/]Users[\\/][^\\/]+(?=[\\/]|$)/, '~')
    .replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
}

/** A path's file name and the folder it is in, for a file's header. */
export function splitPath(path) {
  const text = homeToTilde(path);
  const cut = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  return cut < 0 ? { name: text, dir: '' } : { name: text.slice(cut + 1), dir: text.slice(0, cut) };
}

/** Lines of text, without the one empty line a trailing newline makes. */
function linesOf(text) {
  const lines = String(text ?? '').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** What an Edit, a MultiEdit or a Write adds and removes, counted in lines. */
export function lineCounts(name, input) {
  const count = text => (typeof text === 'string' && text !== '' ? linesOf(text).length : 0);
  if (!input || typeof input !== 'object') return { added: 0, removed: 0 };
  if (name === 'Write') return { added: count(input.content), removed: 0 };
  const edits = name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : [input];
  let added = 0;
  let removed = 0;
  for (const edit of edits) {
    added += count(edit?.new_string ?? edit?.newText);
    removed += count(edit?.old_string ?? edit?.oldText);
  }
  return { added, removed };
}

/** The part of some output to show: its first or last `n` lines, and how many are left out. */
export function someLines(text, n = SHOWN_LINES, from = 'end') {
  const lines = linesOf(text);
  if (lines.length <= n) return { shown: lines.join('\n'), hidden: 0, total: lines.length };
  const shown = from === 'end' ? lines.slice(-n) : lines.slice(0, n);
  return { shown: shown.join('\n'), hidden: lines.length - n, total: lines.length };
}

/** The files a Glob or Grep answered with: one per line, blank lines and the "none" answer left out. */
export function fileList(text) {
  return linesOf(text).map(line => line.trim()).filter(line => line && !/^No (files|matches) found/i.test(line));
}

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** A file's header: its name, the folder it is in, and (for changes) +added −removed. */
function fileHeader(path, counts) {
  const { name, dir } = splitPath(path);
  const head = el('div', 'tv-file');
  head.append(el('span', 'tv-name', name));
  if (dir) head.append(el('span', 'tv-dir', dir));
  if (counts) {
    const badge = el('span', 'tv-count');
    badge.append(el('span', 'tv-plus', `+${counts.added}`), document.createTextNode(' '), el('span', 'tv-minus', `−${counts.removed}`));
    head.append(badge);
  }
  return head;
}

/**
 * Some text, shortened to SHOWN_LINES with "Show all N lines" for the rest.
 * textContent throughout: this is tool output and file content, never markup.
 */
function linesBlock(cls, text, from) {
  const wrap = el('div', cls);
  const part = someLines(text, SHOWN_LINES, from);
  const pre = el('div', 'tv-lines', part.shown);
  wrap.append(pre);
  if (part.hidden) {
    const more = el('button', 'tv-more', `Show all ${part.total} lines`);
    more.type = 'button';
    more.addEventListener('click', event => {
      event.stopPropagation();
      pre.textContent = linesOf(text).join('\n');
      more.remove();
    });
    wrap.append(more);
  }
  return wrap;
}

/** The "Raw" switch: today's exact arguments and result, for when something needs checking. */
function rawSwitch(block) {
  const button = el('button', 'tv-raw', 'Raw');
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', event => {
    event.stopPropagation();
    const on = block.classList.toggle('show-raw');
    button.setAttribute('aria-pressed', String(on));
  });
  return button;
}

/**
 * Adds a step's view to its body when the step starts. Returns false (and adds
 * nothing) for a tool without one, which keeps its raw arguments and result.
 */
export function drawToolView(block, name, input) {
  const kind = toolKind(name);
  if (!kind || !input || typeof input !== 'object') return false;
  const body = block.querySelector('.tool-body');
  if (!body) return false;
  const view = el('div', `tv tv-${kind}`);
  if (kind === 'command') {
    const cmd = el('div', 'tv-cmd');
    cmd.append(el('span', 'tv-prompt', '$'), document.createTextNode(` ${String(input.command ?? '')}`));
    view.append(cmd, el('div', 'tv-out'));
  } else if (kind === 'edit') {
    view.append(fileHeader(input.file_path ?? '', lineCounts(name, input)));
    // The diff transcript.mjs already builds for an Edit moves under the header.
    const diff = body.querySelector('.tool-diff');
    if (diff) view.append(diff);
  } else if (kind === 'write') {
    view.append(fileHeader(input.file_path ?? '', lineCounts(name, input)));
    view.append(linesBlock('tv-new', String(input.content ?? ''), 'start'));
  } else if (kind === 'read') {
    view.append(fileHeader(input.file_path ?? ''), el('div', 'tv-out'));
  } else if (kind === 'files') {
    const what = name === 'Grep' ? `Searched for ${input.pattern ?? ''}` : `Looked for ${input.pattern ?? ''}`;
    view.append(el('div', 'tv-what', what), el('div', 'tv-out'));
  }
  view.append(rawSwitch(block));
  body.prepend(view);
  block.classList.add('has-view');
  return true;
}

/** Fills a step's view with its result when the step ends. */
export function fillToolView(block, name, content, isError) {
  const view = block.querySelector('.tv');
  const out = view?.querySelector('.tv-out');
  if (!view || !out) return;
  const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
  out.textContent = '';
  const kind = toolKind(name);
  if (kind === 'files' && !isError) {
    const files = fileList(text);
    if (!files.length) {
      out.append(el('div', 'tv-none', 'Nothing found.'));
      return;
    }
    const list = el('div', 'tv-list');
    for (const file of files.slice(0, SHOWN_LINES)) list.append(el('div', 'tv-row', homeToTilde(file)));
    out.append(list);
    if (files.length > SHOWN_LINES) out.append(el('div', 'tv-none', `and ${files.length - SHOWN_LINES} more`));
    return;
  }
  // A command's output ends where it matters: its last lines. A file is read from the top.
  out.append(linesBlock(isError ? 'tv-text is-error' : 'tv-text', text, kind === 'read' ? 'start' : 'end'));
}

// ─────────────────────────────────────────────────────────────────────────────
// A step as a line of words (board 14A)
// ─────────────────────────────────────────────────────────────────────────────
// Folded, a run of steps used to read "Ran 4 tools · 1 failed", and each step
// "Glob **/*.test.ts  DONE" behind one wrench. Now each step is a line a person
// would write, with an icon for its kind and how it ended, and the run reads
// "Worked for 18s · 4 steps". A command's line is its own description, as
// Golaam wrote it: Golaam's words are never reworded here, only labelled.

const icon = paths => `<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
/** One icon per kind of work. */
export const STEP_ICONS = {
  search: icon('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
  file: icon('<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6"/>'),
  term: icon('<path d="M4 17l6-5-6-5"/><path d="M12 19h8"/>'),
  pencil: icon('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>'),
  mail: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>'),
  globe: icon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>'),
  tool: icon('<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>'),
  helper: icon('<path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z"/><path d="M18 15l.9 2.1L21 18l-2.1.9L18 21l-.9-2.1L15 18l2.1-.9z"/>'),
  play: icon('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M10 9l5 3-5 3z"/>'),
};

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const firstLine = (text, max = 90) => {
  const line = String(text ?? '').trim().split('\n')[0];
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};
const hostOf = url => { try { return new URL(url).host; } catch { return firstLine(url, 60); } };

/**
 * A step in words: its icon, its line, and how it ended (`tail`), from its
 * input and, once it has one, its result. `tail.tone` is ok, fail, plain
 * (a count or a pattern) or counts (+added −removed).
 */
export function describeStep(name, input, result) {
  const i = input && typeof input === 'object' ? input : {};
  const done = Boolean(result);
  const failed = Boolean(result?.isError);
  const text = typeof result?.text === 'string' ? result.text : '';
  const fail = { tone: 'fail', text: 'failed' };
  const kind = toolKind(name);
  if (kind === 'command') {
    return { icon: 'term', text: firstLine(i.description) || firstLine(i.command) || name, tail: !done ? null : failed ? fail : { tone: 'ok', text: '' } };
  }
  if (kind === 'edit' || kind === 'write') {
    const { name: file } = splitPath(i.file_path ?? '');
    const verb = kind === 'write' ? 'Wrote' : 'Edited';
    return { icon: 'pencil', text: `${verb} ${file || 'a file'}`, tail: failed ? fail : { tone: 'counts', ...lineCounts(name, i) } };
  }
  if (kind === 'read') {
    const { name: file } = splitPath(i.file_path ?? '');
    // A document Golaam gave as text starts "[name: what it was]" (golaam/plugins/documents.mjs): that, not a line count.
    const document = /(?:^|\n)1: \[[^\]\n]+?: ([^\]\n]+)\](?:\n|$)/.exec(String(text ?? ''))?.[1];
    // The file's own lines: numbered by the read tool ("1: …" OpenCode's, "1\t…" Claude's), not its wrapping.
    const numbered = linesOf(text).filter(l => /^\s*\d+(: |:$|\t)/.test(l)).length;
    return { icon: 'file', text: `Read ${file || 'a file'}`, tail: !done ? null : failed ? fail : { tone: 'plain', text: document ?? plural(numbered || linesOf(text).length, 'line') } };
  }
  if (name === 'Glob') {
    const pattern = String(i.pattern ?? '');
    if (!done) return { icon: 'search', text: `Looking for ${pattern}`, tail: null };
    if (failed) return { icon: 'search', text: `Looked for ${pattern}`, tail: fail };
    const n = fileList(text).length;
    return { icon: 'search', text: n ? `Found ${plural(n, 'file')}` : 'Found no files', tail: { tone: 'plain', text: pattern } };
  }
  if (name === 'Grep') {
    const unit = i.output_mode === 'content' ? 'line' : 'file';
    return { icon: 'search', text: `Searched for ${String(i.pattern ?? '')}`, tail: !done ? null : failed ? fail : { tone: 'plain', text: plural(fileList(text).length, unit) } };
  }
  if (name === 'WebSearch') {
    return { icon: 'globe', text: `Searched the web for “${firstLine(i.query, 70)}”`, tail: failed ? fail : null };
  }
  if (name === 'WebFetch') {
    return { icon: 'globe', text: `Read ${hostOf(i.url)}`, tail: failed ? fail : null };
  }
  // A helper Golaam starts for a job (the Agent tool): its own description, as written.
  if (name === 'Agent' || name === 'Task') {
    return { icon: 'helper', text: firstLine(i.description) || 'A helper', tail: !done ? null : failed ? fail : { tone: 'ok', text: '' } };
  }
  // Your mail (board "Mail at the desk"): what it did, in the same words as the Next terminal's line.
  if (name === 'Mail') {
    const step = mailStep(i, done && !failed ? text : '');
    const tail = failed ? fail : step.tail ? { tone: step.tail === 'sent' ? 'ok' : 'plain', text: step.tail } : null;
    return { icon: 'mail', text: `Mail · ${step.text}`, tail };
  }
  // A form filled (board 5.2): the same words as the Next terminal's "● Documents …" line.
  if (name === 'FillPdfForm') {
    const step = formStep(i, done && !failed ? text : '');
    return { icon: 'file', text: `Documents · ${step.text}`, tail: failed ? fail : step.tail ? { tone: 'plain', text: step.tail } : null };
  }
  // A document made (step 8, U8): the same words as the Next terminal's "● Documents Made price-list.pdf".
  if (name === 'MakeDocument') {
    const step = madeStep(i, done && !failed ? text : '');
    return { icon: 'file', text: `Documents · ${step.text}`, tail: failed ? fail : step.tail ? { tone: 'plain', text: step.tail } : null };
  }
  // Hearing a recording (Studio's Edit room): which file, then how many words.
  if (name === 'Listen' || name === 'mcp__golaam__Listen') {
    const { name: file } = splitPath(String(i.file ?? ''));
    const words = /: ([\d,]+) words?\./.exec(text)?.[1];
    return { icon: 'file', text: `Listen · ${file || 'a recording'}`, tail: failed ? fail : !done ? null : { tone: 'plain', text: words ? `${words} words` : 'heard' } };
  }
  // Editing a recording by its words: reading them, then the cut and its new length.
  if (name === 'EditRecording' || name === 'mcp__golaam__EditRecording') {
    const { name: file } = splitPath(String(i.file ?? ''));
    if ((i.action ?? 'words') === 'words') return { icon: 'file', text: `Edit · reading the words of ${file || 'a recording'}`, tail: failed ? fail : null };
    if (i.action === 'clips') {
      const count = /^Made (\d+) clips?/.exec(text)?.[1];
      return { icon: 'pencil', text: `Clips · ${file || 'a recording'}`, tail: failed ? fail : !done ? null : { tone: 'plain', text: count ? plural(Number(count), 'clip') : 'made' } };
    }
    const length = /: (\d+:\d\d) → (\d+:\d\d)\./.exec(text);
    return { icon: 'pencil', text: `Edit · ${file || 'a recording'}`, tail: failed ? fail : !done ? null : { tone: 'plain', text: length ? `${length[1]} → ${length[2]}` : 'made' } };
  }
  // Packing a finished thing ready to post (Studio, slice 4e): which one, then that it is packed.
  if (name === 'ReadyToPost' || name === 'mcp__golaam__ReadyToPost') {
    const { name: file } = splitPath(String(i.for ?? ''));
    return { icon: 'file', text: `Ready to post · ${file || 'what was made'}`, tail: failed ? fail : !done ? null : { tone: 'plain', text: 'packed' } };
  }
  // A picture, a video or a voice: what it makes, then how many (film R: the line showed the words to avoid).
  const media = { MakePicture: ['Picture', 'picture', 'prompt'], MakeVideo: ['Video', 'video', 'prompt'], MakeSpeech: ['Voice', 'voice', 'text'] }[String(name).replace(/^mcp__golaam__/, '')];
  if (media) {
    const [label, unit, key] = media;
    if (i.action === 'list') return { icon: 'tool', text: `${label} · which engines are connected`, tail: failed ? fail : null };
    const count = /^Made (\d+|a) /.exec(text)?.[1];
    const tail = failed ? fail : !done ? null : { tone: 'plain', text: count ? plural(count === 'a' ? 1 : Number(count), unit) : 'made' };
    return { icon: 'tool', text: `${label} · ${firstLine(i[key], 70)}`, tail };
  }
  // Golaam's picks for Play (web-ui/play-picks.mjs): what it looked through, then what it picked.
  if (name === 'play_picks' || name === 'mcp__golaam__play_picks') {
    const step = playStep(i, done && !failed ? text : '');
    return { icon: 'play', text: `Play · ${step.text}`, tail: failed ? fail : step.tail };
  }
  // OpenCode's and Claude Code's skill step, and Claude on the plan's (Golaam's skills, film R).
  if (name === 'Skill' || name === 'skill' || name === 'mcp__golaam__skill') {
    const skill = [i.skill, i.name].find(v => typeof v === 'string' && v) ?? 'a';
    return { icon: 'helper', text: `Used the ${skill} skill`, tail: failed ? fail : i.args ? { tone: 'plain', text: firstLine(i.args, 50) } : null };
  }
  // Any other tool: its name and its first short piece of text, never its raw input.
  const summary = summarizeToolInput(name, i);
  const plain = summary && !summary.trim().startsWith('{')
    ? summary
    : Object.values(i).find(v => typeof v === 'string' && v.trim() && v.length <= 120) ?? '';
  return { icon: 'tool', text: plain ? `${name} ${firstLine(plain, 70)}` : name, tail: !done ? null : failed ? fail : null };
}

/** A play_picks step: "looked through your comedy films" · "40 titles"; "picked 5 for tonight" · "on Play's Home". */
export function playStep(input, result = '') {
  if (input.action === 'pick') {
    const count = Array.isArray(input.picks) ? input.picks.length : 0;
    const refused = /^Not saved/.test(result);
    return {
      text: count ? `picked ${count} for tonight` : 'picking for tonight',
      tail: !result ? null : refused ? { tone: 'fail', text: 'not saved' } : { tone: 'ok', text: "on Play's Home" },
    };
  }
  const kind = input.type === 'movie' ? 'films' : input.type === 'series' ? 'shows' : 'titles';
  const what = input.query ? `searched your add-ons for “${firstLine(input.query, 40)}”` : `looked through your${input.genre ? ` ${firstLine(input.genre, 20).toLowerCase()}` : ''} ${kind}`;
  const found = /^(\d+) titles/.exec(result)?.[1];
  return { text: what, tail: !result ? null : found ? { tone: 'plain', text: plural(Number(found), 'title') } : { tone: 'plain', text: 'none' } };
}

/** A duration as people say it: 18s, 1m 12s, 1h 3m. */
export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h}h ${m % 60}m` : `${h}h`;
}

/**
 * A folded run in words: "Worked for 18s · 4 steps · 1 failed", "Working · 3
 * steps" while it runs, or without a time when one is not known. A single step
 * names itself instead ("Read discount.ts"), as before: it says more; once
 * done, with how it ended ("Mail · saved deposit-form.pdf · 2 pages"), so the
 * result is seen without opening it (board 5.2; the user, 2026-10-28).
 */
export function runSummary({ steps, failed = 0, running = false, ms = null, single = '', tail = '' }) {
  if (steps === 1 && single) return running ? `${single}…` : failed ? `${single} · failed` : tail ? `${single} · ${tail}` : single;
  const lead = running ? 'Working' : ms != null ? `Worked for ${formatDuration(ms)}` : 'Worked';
  return `${lead} · ${plural(steps, 'step')}${failed ? ` · ${failed} failed` : ''}`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Under each answer (board 13B)
// ─────────────────────────────────────────────────────────────────────────────

/** The quiet line under an answer: which model said it and how long it took. Empty when neither is known. */
export function answerMeta(model, ms) {
  const parts = [];
  if (typeof model === 'string' && model.trim()) parts.push(model.trim());
  if (Number.isFinite(ms) && ms > 0) parts.push(formatDuration(ms));
  return parts.join(' · ');
}

/**
 * Golaam's mark above an answer (board 24): the Activity pill's copper orb in
 * place of the letter G. It breathes (`is-live`) while its answer is being
 * written and rests once the turn is over. Who is speaking is already said by
 * the "golaam" label beside it, so the orb itself is hidden from screen readers.
 */
export function answerAvatar(live = false) {
  return `<div class="avatar${live ? ' is-live' : ''}" aria-hidden="true"></div>`;
}

/**
 * An answer, cut into pieces for reading aloud: at sentence and line ends,
 * none longer than `max`. A browser can stop partway through one long spoken
 * passage; a queue of short ones reads to the end, and Stop ends them all.
 */
export function speechChunks(text, max = 220) {
  const pieces = String(text ?? '').replace(/\s+\n/g, '\n').split(/(?<=[.!?।])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const piece of pieces) {
    if (piece.length <= max) { out.push(piece); continue; }
    let rest = piece;
    while (rest.length > max) {
      const cut = rest.lastIndexOf(' ', max);
      const at = cut > max / 2 ? cut : max;
      out.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

/**
 * The same pieces, for the voice picked in Settings → Voices: each one a trip
 * to its engine, so the first sentence goes alone (it starts speaking sooner)
 * and the rest are joined up to `max` characters (fewer trips, fewer seams).
 */
export function speechGroups(pieces, max = 600) {
  const out = [];
  for (const piece of pieces) {
    const last = out.length > 1 ? out[out.length - 1] : null;
    if (last !== null && last.length + 1 + piece.length <= max) out[out.length - 1] = `${last} ${piece}`;
    else out.push(piece);
  }
  return out;
}

// ─────────────────────────────────────────────────────────────────────────────
// Golaam asks, in the chat (board 16)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What a permission ask says: a question in words, and what exactly would
 * happen (the command, or the file). `go` names the button that says yes.
 * A command's description is the AI's own words, so it is `says`, shown as
 * Golaam saying it (board 7), never the question; `folder` is where it runs,
 * which Golaam's server checked (routes/opencode.mjs stepFacts).
 */
export function permissionWords(toolName, input) {
  const i = input && typeof input === 'object' ? input : {};
  const name = typeof toolName === 'string' && toolName ? toolName : 'a tool';
  if (toolKind(name) === 'command') {
    const says = typeof i.description === 'string' ? firstLine(i.description) : '';
    const folder = typeof i.folder === 'string' ? homeToTilde(i.folder) : '';
    return { title: 'Run this command?', command: String(i.command ?? ''), path: '', go: 'Run it', says, folder };
  }
  if (toolKind(name) === 'edit' || toolKind(name) === 'write') {
    const { name: file } = splitPath(i.file_path ?? '');
    // A file that does not exist yet is saved, not edited (step 7, U5; routes/opencode.mjs withStep marks it).
    if (i.isNew) return { title: `Save a new file: ${file || 'a file'}?`, command: '', path: homeToTilde(i.file_path ?? ''), go: 'Save it' };
    return { title: `${toolKind(name) === 'write' ? 'Write' : 'Edit'} ${file || 'a file'}?`, command: '', path: homeToTilde(i.file_path ?? ''), go: 'Allow' };
  }
  // Step 7 (U2): "Use WebFetch?" named the tool; a person needs what happens, and where.
  if (name === 'WebFetch') return { title: 'Read this web page?', command: '', path: String(i.url ?? ''), go: 'Read it' };
  if (name === 'WebSearch') return { title: 'Search the web?', command: '', path: String(i.query ?? ''), go: 'Search' };
  // Step 7 (U10): a model guessed "/workspace" and a yes made C:\workspace; the card names the exact place.
  if (name === 'files outside this folder') {
    const places = [...(Array.isArray(i.folders) ? i.folders : []), ...(i.file ? [i.file] : [])].map(p => homeToTilde(String(p).replace(/[\\/]\*$/, ''))).filter(Boolean);
    return { title: "Use a place outside this chat's folder?", command: String(i.command ?? ''), path: [...new Set(places)].join(' · '), go: 'Allow' };
  }
  return { title: `Use ${name}?`, command: '', path: '', go: 'Allow' };
}
