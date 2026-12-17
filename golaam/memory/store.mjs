// ─────────────────────────────────────────────────────────────────────────────
// Golaam's memory: one store, read and changed by every door
// ─────────────────────────────────────────────────────────────────────────────
// The doors: Settings > Memory (web-ui/routes/memory.mjs), every chat on every
// OpenCode provider (golaam/plugins/memory.mjs: the `memory` tool, and the
// snapshot in the chat's instructions), and Claude on the user's plan (the
// same, through the server). One store, so the page, the chats and the model
// can never read one file two ways.
//
// In golaam-next's own home (never the old Golaam's, golaam/DEVELOPING.md 2026-10-01):
//   memory/USER.md            about the user: every chat, folder and provider
//   GOLAAM.md                 the user's own instructions, written in Settings
//   memory/work/<folder>.md   one folder's notes, for chats working there
//
// Behaviour kept from the old Golaam (its src/memdir/userMemory.ts, rewritten
// here): one fact per "- " line; each fact's origin on a hidden
// `<!-- golaam: from=chat|settings on=YYYY-MM-DD -->` line just above it,
// stripped before the model sees anything (where a fact came from costs no
// tokens); forget only when exactly ONE thing matches ("forgetting the wrong
// memory is worse than asking which"); Settings names a fact by its whole
// text; a small tool instead of a manual for writing files (the old manual
// cost ~3,100 tokens a turn and small models could not follow it).
//
// Ideas from Hermes Agent (MIT, NousResearch/hermes-agent), tailored:
//   - a FROZEN snapshot per chat (snapshot()), so a chat's instructions stay
//     byte-identical and the provider's prompt cache keeps working; a fact
//     saved mid-chat shows from the next chat; usage is shown in the snapshot;
//   - when full, the change is refused with "tidy up first" (update or
//     forget), never trimmed silently;
//   - a safety check before anything is saved, since memory goes into every
//     chat's instructions. Hermes also matches English phrases; golaam-next
//     has no hardcoded language (the user's rule), so the check here is only
//     what does not depend on language: invisible, direction and control
//     characters; markup or comment syntax (a fact could otherwise fake an
//     origin line or close the snapshot early); and over-long facts.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const USER_MAX = 4_000;
export const FOLDER_MAX = 4_000;
export const INSTRUCTIONS_MAX = 20_000;
export const FACT_MAX = 600;
/** One skill's words, and all of them together: they go into every chat's snapshot. */
export const SKILL_MAX = 1_500;
export const SKILLS_MAX = 8_000;
const TITLE_MAX = 60;
const WHEN_MAX = 200;

const USER_HEADER = [
  '# About you',
  '',
  'What Golaam has learned about you. It is loaded in every chat, in every folder, on every model. Edit or forget anything in Settings > Memory.',
  '',
];
const folderHeader = folder => [`# Notes for ${folder}`, '', 'What Golaam keeps for chats working in this folder.', ''];

const ORIGIN = /^<!--\s*golaam:\s*from=(chat|settings)\s+on=(\d{4}-\d{2}-\d{2})\s*-->$/;
const isOrigin = line => line !== undefined && ORIGIN.test(line.trim());
const isEntry = line => /^\s*-\s+/.test(line);
const entryText = line => line.replace(/^\s*-\s+/, '').trim();
const oneLine = text => String(text ?? '').replace(/\s+/g, ' ').trim();
const norm = s => s.toLowerCase().replace(/[\s.]+$/g, '').replace(/\s+/g, ' ').trim();
const sameFact = (a, b) => norm(a) === norm(b);
const contains = (line, needle) => line.toLowerCase().includes(needle.toLowerCase().trim());

function isoDay(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** What the model is given of a file: everything but the origin lines. */
function visible(lines) {
  return lines.filter(line => !isOrigin(line)).join('\n');
}

/** The lines without the fact at `index`, and without its origin line. */
function withoutEntry(lines, index) {
  const from = isOrigin(lines[index - 1]) ? index - 1 : index;
  return [...lines.slice(0, from), ...lines.slice(index + 1)];
}

// Soft hyphen, Mongolian vowel separator, zero-width space, the direction marks and isolates, word
// joiner and invisible operators, byte-order mark, tag characters. NOT the joiners ZWNJ (U+200C) and
// ZWJ (U+200D): ordinary spelling in Bengali, Persian, Hindi and joined emoji (break-it M8).
const INVISIBLE = /[\u00AD\u180E\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]|[\u{E0000}-\u{E007F}]/u;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const MARKUP = /<!--|-->|<\/?[A-Za-z][^>]*>|```/;

/**
 * Why a fact may not be saved, or null. Language-neutral on purpose (see the
 * header): characters and syntax, never words.
 */
export function unsafeReason(text) {
  const raw = String(text ?? '');
  if (INVISIBLE.test(raw)) return 'it has hidden characters (invisible or direction-changing ones)';
  if (CONTROL.test(raw)) return 'it has control characters';
  if (MARKUP.test(raw)) return 'it has markup or comment syntax';
  if (oneLine(raw).length > FACT_MAX) return `it is longer than ${FACT_MAX} characters`;
  return null;
}

/** Why a skill's words (several lines) may not be kept, or null: the same language-neutral check as a fact's. */
function unsafeWords(text, max) {
  const raw = String(text ?? '');
  if (INVISIBLE.test(raw)) return 'it has hidden characters (invisible or direction-changing ones)';
  if (CONTROL.test(raw)) return 'it has control characters';
  if (MARKUP.test(raw)) return 'it has markup or comment syntax';
  if (raw.trim().length > max) return `it is longer than ${max} characters`;
  return null;
}

/** A skill's folder name from its title, in any script: letters and digits, joined by "-". */
export function skillName(title) {
  return String(title ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, TITLE_MAX) || 'skill';
}

/** A folder's file name: readable, and unique by a hash of the whole path. */
export function folderKey(folder) {
  const full = path.resolve(String(folder));
  const same = process.platform === 'win32' ? full.toLowerCase() : full;
  const readable = same.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(-60) || 'folder';
  const hash = crypto.createHash('sha1').update(same).digest('hex').slice(0, 10);
  return `${readable}-${hash}`;
}

/**
 * @param {{ home: string, now?: () => Date }} options  home: golaam-next's home.
 */
export function createMemoryStore({ home, now = () => new Date() }) {
  const userFile = path.join(home, 'memory', 'USER.md');
  const instructionsFile = path.join(home, 'GOLAAM.md');
  const workFile = folder => path.join(home, 'memory', 'work', `${folderKey(folder)}.md`);

  async function read(file) {
    try {
      return (await fsp.readFile(file, 'utf8')).replace(/\r\n/g, '\n');
    } catch {
      return '';
    }
  }

  /** Write by replacing the file whole: a reader never sees half of it. */
  async function write(file, text) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, text, 'utf8');
    await fsp.rename(tmp, file);
  }

  // Changes one at a time within this process: each is a read-modify-write.
  let queue = Promise.resolve();
  const serial = fn => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  /** One of the two fact files: where it is, its header, and its limit. */
  function place(about, folder) {
    if (about === 'folder') {
      if (!folder) return null;
      return { file: workFile(folder), header: folderHeader(folder), max: FOLDER_MAX, name: 'this folder' };
    }
    return { file: userFile, header: USER_HEADER, max: USER_MAX, name: 'the user' };
  }

  async function linesOf(p) {
    const text = await read(p.file);
    return text ? text.split('\n') : [...p.header];
  }

  function full(p) {
    return `What Golaam remembers about ${p.name} is full (${p.max.toLocaleString('en-US')} characters). Tidy it up first: merge facts that overlap into shorter ones (update), or forget what no longer matters, then try again.`;
  }

  /** Add a fact. `source`: 'chat' (the tool) or 'settings' (the page). */
  function remember({ about = 'user', text, folder, source = 'chat' }) {
    return serial(async () => {
      const fact = oneLine(text);
      if (!fact) return { ok: false, message: 'Nothing to remember: the text is empty.' };
      const unsafe = unsafeReason(text);
      if (unsafe) return { ok: false, message: `Not saved: ${unsafe}. Memory goes into every chat, so it keeps plain facts only.` };
      const p = place(about, folder);
      if (!p) return { ok: false, message: 'No folder to remember this for.' };
      const lines = await linesOf(p);
      if (lines.some(line => isEntry(line) && sameFact(entryText(line), fact))) return { ok: true, message: `Already remembered: ${fact}` };
      while (lines.length && lines[lines.length - 1] === '') lines.pop();
      if (lines.length && !isEntry(lines[lines.length - 1])) lines.push('');
      lines.push(`<!-- golaam: from=${source} on=${isoDay(now())} -->`, `- ${fact}`, '');
      if (visible(lines).length > p.max) return { ok: false, message: full(p) };
      await write(p.file, lines.join('\n'));
      return { ok: true, message: `Remembered: ${fact}` };
    });
  }

  /** Replace the one fact matching `old` (part of it is enough) with `text`. */
  function update({ about = 'user', old, text, folder, source = 'chat' }) {
    return serial(async () => {
      const fact = oneLine(text);
      const needle = oneLine(old);
      if (!needle) return { ok: false, message: 'Say which remembered fact to change.' };
      if (!fact) return { ok: false, message: 'Nothing to change it to: the text is empty. To drop it, forget it.' };
      const unsafe = unsafeReason(text);
      if (unsafe) return { ok: false, message: `Not saved: ${unsafe}. Memory goes into every chat, so it keeps plain facts only.` };
      const p = place(about, folder);
      if (!p) return { ok: false, message: 'No folder to change this for.' };
      const lines = await linesOf(p);
      const hits = lines.flatMap((line, i) => (isEntry(line) && contains(entryText(line), needle) ? [i] : []));
      if (hits.length === 0) return { ok: false, message: `Nothing remembered about ${p.name} matches "${needle}".` };
      if (hits.length > 1) return { ok: false, message: `${hits.length} remembered facts match "${needle}":\n${hits.map(i => `- ${entryText(lines[i])}`).join('\n')}\nSay which one.` };
      const at = hits[0];
      const was = entryText(lines[at]);
      let rest = withoutEntry(lines, at);
      if (rest.some(line => isEntry(line) && sameFact(entryText(line), fact))) {
        await write(p.file, rest.join('\n'));
        return { ok: true, message: `Already remembered: ${fact} (removed: ${was})` };
      }
      const from = isOrigin(lines[at - 1]) ? at - 1 : at;
      rest = [...rest.slice(0, from), `<!-- golaam: from=${source} on=${isoDay(now())} -->`, `- ${fact}`, ...rest.slice(from)];
      if (visible(rest).length > p.max) return { ok: false, message: full(p) };
      await write(p.file, rest.join('\n'));
      return { ok: true, message: `Changed: ${was} -> ${fact}` };
    });
  }

  /** Forget the one fact matching `text`, about the user or this folder. */
  function forget({ text, folder }) {
    return serial(async () => {
      const needle = oneLine(text);
      if (!needle) return { ok: false, message: 'Say what to forget.' };
      const places = [place('user'), ...(folder ? [place('folder', folder)] : [])];
      const hits = [];
      for (const p of places) {
        const lines = (await read(p.file)).split('\n');
        lines.forEach((line, i) => { if (isEntry(line) && contains(entryText(line), needle)) hits.push({ p, lines, i }); });
      }
      if (hits.length === 0) return { ok: false, message: `Nothing remembered matches "${needle}".` };
      if (hits.length > 1) return { ok: false, message: `${hits.length} remembered things match "${needle}":\n${hits.map(h => `- about ${h.p.name}: ${entryText(h.lines[h.i])}`).join('\n')}\nSay which one.` };
      const { p, lines, i } = hits[0];
      await write(p.file, withoutEntry(lines, i).join('\n'));
      return { ok: true, message: `Forgotten: ${entryText(lines[i])}` };
    });
  }

  function factsOf(lines) {
    return lines.flatMap((line, i) => {
      if (!isEntry(line)) return [];
      const mark = ORIGIN.exec(lines[i - 1]?.trim() ?? '');
      return [mark ? { text: entryText(line), from: mark[1], on: mark[2] } : { text: entryText(line) }];
    });
  }

  // ── Settings > Memory: a fact named by its whole text, never by a part ──

  const GONE = 'That line is no longer in memory. It may have been changed somewhere else; the list is now up to date.';

  function byWholeText(about, folder, fact, change) {
    return serial(async () => {
      const p = place(about, folder);
      if (!p) return { ok: false, message: GONE };
      const lines = (await read(p.file)).split('\n');
      const at = lines.findIndex(line => isEntry(line) && entryText(line) === String(fact ?? '').trim());
      if (at < 0) return { ok: false, message: GONE };
      return change(p, lines, at);
    });
  }

  const editFact = (fact, text) => {
    if (!oneLine(text)) return forgetFact(fact);
    const unsafe = unsafeReason(text);
    if (unsafe) return Promise.resolve({ ok: false, message: `Not saved: ${unsafe}. Memory goes into every chat, so it keeps plain facts only.` });
    return byWholeText('user', null, fact, async (p, lines, at) => {
      const next = oneLine(text);
      let rest = withoutEntry(lines, at);
      if (rest.some(line => isEntry(line) && sameFact(entryText(line), next))) {
        await write(p.file, rest.join('\n'));
        return { ok: true, message: `Already remembered: ${next}` };
      }
      const from = isOrigin(lines[at - 1]) ? at - 1 : at;
      rest = [...rest.slice(0, from), `<!-- golaam: from=settings on=${isoDay(now())} -->`, `- ${next}`, ...rest.slice(from)];
      if (visible(rest).length > p.max) return { ok: false, message: `That would be more than ${p.max.toLocaleString('en-US')} characters. Shorten it, or forget something else first.` };
      await write(p.file, rest.join('\n'));
      return { ok: true, message: `Changed to: ${next}` };
    });
  };

  const forgetFact = fact => byWholeText('user', null, fact, async (p, lines, at) => {
    await write(p.file, withoutEntry(lines, at).join('\n'));
    return { ok: true, message: `Forgotten: ${entryText(lines[at])}` };
  });

  // A folder note is named by its whole line ("- text"), as the page sends it back.
  const forgetNote = (line, folder) => byWholeText('folder', folder, entryText(String(line ?? '')), async (p, lines, at) => {
    await write(p.file, withoutEntry(lines, at).join('\n'));
    return { ok: true, message: `Forgotten for this folder: ${entryText(lines[at])}` };
  });

  function saveInstructions(text) {
    return serial(async () => {
      const t = String(text ?? '');
      if (t.length > INSTRUCTIONS_MAX) return { ok: false, message: `Instructions are limited to ${INSTRUCTIONS_MAX.toLocaleString('en-US')} characters: every chat carries them.` };
      await write(instructionsFile, t.replace(/\s*$/, t.trim() ? '\n' : ''));
      return { ok: true, message: 'Saved. New chats follow them.' };
    });
  }

  // ── How the user likes things done: skills (board 5.4) ─────────────────────
  // Each one an OpenCode skill file (<home>/skills/<name>/SKILL.md: name and
  // description in its head), its origin on the same hidden line as a fact's.
  // In the snapshot, so a skill kept mid-chat works from the next chat on every
  // model with no engine restart (OpenCode reads its skill folders once).
  const skillsDir = path.join(home, 'skills');
  const skillFile = name => path.join(skillsDir, name, 'SKILL.md');
  const quoted = v => JSON.stringify(String(v));

  function parseSkill(name, text) {
    const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
    if (!m) return null;
    const head = {};
    for (const line of m[1].split('\n')) {
      const kv = /^(\w+):\s*(.*)$/.exec(line);
      if (!kv) continue;
      try { head[kv[1]] = kv[2].startsWith('"') ? JSON.parse(kv[2]) : kv[2].trim(); } catch { head[kv[1]] = kv[2].trim(); }
    }
    const lines = m[2].split('\n');
    const origin = lines.find(isOrigin)?.trim().match(ORIGIN);
    const body = lines.filter(l => !isOrigin(l)).join('\n').trim();
    return { name, title: head.title || head.name || name, when: head.description ?? '', text: body, from: origin?.[1] ?? 'settings', on: origin?.[2] ?? '' };
  }

  async function readSkills() {
    let names = [];
    try { names = (await fsp.readdir(skillsDir, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch {}
    const skills = [];
    for (const name of names) {
      const skill = parseSkill(name, await read(skillFile(name)));
      if (skill?.text) skills.push(skill);
    }
    return skills;
  }

  /**
   * Whether a skill may be kept, before anyone is asked: { ok, skill, before } or { ok: false, message }.
   * `replaces`: the name of the skill it improves (L3a); a new one for a kind of task already kept is refused.
   */
  async function checkSkill({ title, when, text, replaces } = {}) {
    const t = oneLine(title).slice(0, TITLE_MAX);
    const w = oneLine(when);
    const words = String(text ?? '').replace(/\r\n/g, '\n').trim();
    if (!t) return { ok: false, message: 'Name the kind of task this is for (title).' };
    if (!w) return { ok: false, message: 'Say when it is used (when).' };
    if (!words) return { ok: false, message: 'Nothing to learn: the text is empty.' };
    const unsafe = unsafeWords(t, TITLE_MAX) ?? unsafeWords(w, WHEN_MAX) ?? unsafeWords(words, SKILL_MAX);
    if (unsafe) return { ok: false, message: `Not kept: ${unsafe}. Skills go into every chat, so they keep plain words only.` };
    const skills = await readSkills();
    let name;
    let before;
    if (replaces) {
      const old = skills.find(s => s.name === String(replaces) || s.title.toLowerCase() === String(replaces).toLowerCase());
      if (!old) return { ok: false, message: `There is no skill "${replaces}" to improve. Kept: ${skills.map(s => `"${s.title}" (${s.name})`).join(', ') || 'none'}.` };
      name = old.name;
      before = { title: old.title, when: old.when, text: old.text };
    } else {
      name = skillName(t);
      const same = skills.find(s => s.name === name || s.title.toLowerCase() === t.toLowerCase());
      if (same) return { ok: false, message: `Golaam already has a skill for this: "${same.title}" (${same.name}). To improve it, learn again with replaces "${same.name}" and its whole new text.` };
    }
    const others = skills.filter(s => s.name !== name).reduce((n, s) => n + s.text.length, 0);
    if (others + words.length > SKILLS_MAX) return { ok: false, message: `How the user likes things done is full (${SKILLS_MAX.toLocaleString('en-US')} characters). Improve a skill into shorter words, or forget one, first.` };
    return { ok: true, skill: { name, title: before?.title ?? t, when: w, text: words }, ...(before ? { before } : {}) };
  }

  /** Keep a skill (after the user's yes, which is the caller's). `source`: 'chat' or 'settings'. */
  function learn(args = {}, source = 'chat') {
    return serial(async () => {
      const check = await checkSkill(args);
      if (!check.ok) return check;
      const { name, title, when, text } = check.skill;
      await write(skillFile(name), `---\nname: ${name}\ndescription: ${quoted(when)}\ntitle: ${quoted(title)}\n---\n<!-- golaam: from=${source} on=${isoDay(now())} -->\n\n${text}\n`);
      return { ok: true, message: `${check.before ? 'Improved' : 'Learned'}: ${title}`, name };
    });
  }

  /** Settings: new words for a skill kept. */
  const changeSkill = (name, { when, text } = {}) => learn({ title: name, when, text, replaces: name }, 'settings');

  /** Settings: forget a skill, named by its folder (never a path). */
  function forgetSkill(name) {
    return serial(async () => {
      const skill = (await readSkills()).find(s => s.name === String(name ?? ''));
      if (!skill) return { ok: false, message: 'That skill is no longer there.' };
      await fsp.rm(path.join(skillsDir, skill.name), { recursive: true, force: true });
      return { ok: true, message: `Forgotten: ${skill.title}` };
    });
  }

  /** What Settings > Memory shows, for a folder (or none). */
  async function list(folder) {
    const userText = await read(userFile);
    const userLines = userText ? userText.split('\n') : [];
    const work = folder ? await read(workFile(folder)) : '';
    const workLines = work ? work.split('\n') : [];
    const skills = await readSkills();
    return {
      about: { facts: factsOf(userLines), used: userText ? visible(userLines).length : 0, max: USER_MAX },
      ways: { skills, used: skills.reduce((n, s) => n + s.text.length, 0), max: SKILLS_MAX },
      instructions: { path: instructionsFile, text: await read(instructionsFile) },
      work: {
        path: folder ? workFile(folder) : null,
        notes: factsOf(workLines).map(f => ({ line: `- ${f.text}`, ...f })),
        used: work ? visible(workLines).length : 0,
        max: FOLDER_MAX,
      },
    };
  }

  /**
   * The snapshot a chat starts with: the user's own instructions, what is
   * remembered about them and about this folder, with how full each is.
   * Taken once per chat by its caller and reused unchanged (see the header).
   * Empty when there is nothing to say.
   */
  async function snapshot(folder) {
    const { about, ways, instructions, work } = await list(folder);
    const pct = (used, max) => `${Math.round((used / max) * 100)}% - ${used.toLocaleString('en-US')}/${max.toLocaleString('en-US')} characters`;
    const parts = [];
    if (instructions.text.trim()) parts.push(`The user's own instructions:\n${instructions.text.trim()}`);
    if (about.facts.length) parts.push(`About the user [${pct(about.used, about.max)}]:\n${about.facts.map(f => `- ${f.text}`).join('\n')}`);
    if (ways.skills.length) parts.push(`How the user likes things done (skills they approved: follow each whenever its "when" fits; to improve one, learn with replaces its name) [${pct(ways.used, ways.max)}]:\n${ways.skills.map(s => `## ${s.title} (${s.when})\n${s.text}`).join('\n\n')}`);
    if (work.notes.length) parts.push(`Notes for this folder (${folder}) [${pct(work.used, work.max)}]:\n${work.notes.map(n => `- ${n.text}`).join('\n')}`);
    if (!parts.length) return '';
    return `<golaam-memory>\n${parts.join('\n\n')}\n</golaam-memory>\nThis is what Golaam remembers, as of the start of this chat. Keep it up to date with the memory tool: remember lasting facts about the user or this folder, update one that changed, forget one that no longer holds. Never remember secrets.`;
  }

  return {
    files: { user: userFile, instructions: instructionsFile, workFile },
    remember, update, forget, editFact, forgetFact, forgetNote, saveInstructions, list, snapshot,
    checkSkill, learn, changeSkill, forgetSkill,
  };
}
