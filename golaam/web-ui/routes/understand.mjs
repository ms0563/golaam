// ─────────────────────────────────────────────────────────────────────────────
// Applications' one box: what the person is after (board "Applications: find,
// check, track", 3.1, step 2b)
// ─────────────────────────────────────────────────────────────────────────────
//   POST /api/applications/understand { text, provider, model, answers }
//        → { ok, understood, model }
// One call to the model the person picked (engine.talk: text only, no tools),
// told UNDERSTAND_RULE and given their words, their study profile as they typed
// it (routes/studies.mjs) and their answers so far. It answers one JSON object;
// parseUnderstood reads it strictly: whatever is off the shape is cut back,
// never trusted (a small model's answer may be anything). The AI does the
// understanding; nothing here decides by a language, a country or a word.
// What the person said about themselves (learned) and their answer to the
// card's question fill only EMPTY fields of their profile, never overwrite one,
// and only facts about them (YOU_FIELDS without `wish`): what they are after is
// theirs to set in You, each question here being about another place.
// The card's words, both screens: public/sections/understand.mjs.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's own module, plain JavaScript
import { YOU_FIELDS } from '../public/sections/studies.mjs';
import { changeYou, profileText, readYou } from './studies.mjs';
import { unmarkdown } from '../../src/commands/research/modelJson.mjs';

const KEYS = YOU_FIELDS.map(f => f.key);
/** The fields the box may fill: facts about the person, not what they are after. */
const ABOUT_THEM = YOU_FIELDS.filter(f => !f.wish).map(f => f.key);
const KINDS = new Set(['road', 'options', 'people', 'job', 'unclear']);
const MAX_TEXT = 500;
const MAX_ANSWERS = 5;

export const UNDERSTAND_RULE = [
  "You read what a person typed into Golaam's Applications box and say what they are after, for Golaam to act on. Answer with ONE JSON object only, no other text:",
  '{"kind": "road" | "options" | "people" | "job" | "unclear", "title": "", "place": "", "course": "", "level": "", "start": "", "summary": "", "forYou": "", "reads": "", "alsoCards": false, "ask": null, "learned": {}, "jobQuery": ""}',
  '- kind "road": they name where they want to study (a university, a course there, or a group such as a ranking\'s top 20); Golaam researches the whole way there. "options": they want scholarships, admissions or internships found for them without naming the place. "people": they want people to write to (supervisors, professors, research groups working on a field, for a PhD, a research master\'s or a research post); Golaam finds them from their own recent papers. "job": they want a job or a company\'s internship; Golaam\'s Job search runs. "unclear": you cannot tell; summary says what is missing.',
  '- title: a few words naming it. place, course, level, start: as they said them, or "".',
  '- summary: one sentence of what you understood, with the level, subject and start when known.',
  '- forYou: one sentence naming what from their profile below Golaam will use; "" if nothing.',
  "- reads: one sentence on the official pages Golaam will read: the university's own pages; the government's student visa pages for their citizenship when they would study in another country; a funder's own pages. Name only kinds of pages, never a page you are not sure exists.",
  '- alsoCards: true when funding or scholarships matter for this road.',
  '- ask: null, or one question when something Golaam truly needs is missing and not in their profile (their citizenship when it decides who can apply or the visa, the level, when they want to start): {"question": "", "choices": ["", ""], "field": ""}, at most 4 short choices; field is the profile field the answer fills, one of: ' + KEYS.join(', ') + ', or "".',
  '- learned: facts about the person they stated in the box, by these field names: ' + ABOUT_THEM.join(', ') + '. In their words; only what they said.',
  '- jobQuery: for a job, the words to search with; else "".',
  'Write every text in the language the person wrote in. Never guess facts about them.',
].join('\n');

/** What the model is given: their words, their profile as typed, their answers so far. */
export function understandInput({ text, you, answers = [] }) {
  const profile = profileText(you).split('\n').filter(Boolean);
  return [
    `What they typed: ${text}`,
    '',
    'Their profile, in their own words:',
    ...(profile.length ? profile : ['(nothing saved yet)']),
    ...(answers.length ? ['', 'Their answers so far:', ...answers.map(a => `${a.question} → ${a.answer}`)] : []),
  ].join('\n');
}

const words = (v, n) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n) : '');

/** The model's answer, strictly: the shape above or null; anything off it is cut back. */
export function parseUnderstood(answer) {
  const s = unmarkdown(answer);
  const from = s.indexOf('{');
  const to = s.lastIndexOf('}');
  if (from < 0 || to <= from) return null;
  let raw;
  try { raw = JSON.parse(s.slice(from, to + 1)); } catch { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  let ask = null;
  if (raw.ask && typeof raw.ask === 'object' && words(raw.ask.question, 200)) {
    const choices = (Array.isArray(raw.ask.choices) ? raw.ask.choices : []).map(c => words(c, 60)).filter(Boolean).slice(0, 4);
    if (choices.length >= 2) ask = { question: words(raw.ask.question, 200), choices, field: KEYS.includes(raw.ask.field) ? raw.ask.field : '' };
  }
  const learned = {};
  if (raw.learned && typeof raw.learned === 'object' && !Array.isArray(raw.learned)) {
    for (const k of KEYS) {
      const v = raw.learned[k];
      if (typeof v === 'string' && v.trim() && v.trim().length <= 200) learned[k] = v.trim();
    }
  }
  return {
    kind: KINDS.has(raw.kind) ? raw.kind : 'unclear',
    title: words(raw.title, 120),
    place: words(raw.place, 120),
    course: words(raw.course, 120),
    level: words(raw.level, 60),
    start: words(raw.start, 60),
    summary: words(raw.summary, 300),
    forYou: words(raw.forYou, 300),
    reads: words(raw.reads, 300),
    alsoCards: raw.alsoCards === true,
    ask,
    learned,
    jobQuery: words(raw.jobQuery, 200),
  };
}

/** The empty fields of their profile these facts fill: { field: words } of what was saved. */
function fillEmpty(home, facts) {
  const you = readYou(home);
  const fill = Object.fromEntries(Object.entries(facts).filter(([k, v]) => ABOUT_THEM.includes(k) && v && !(typeof you[k] === 'string' && you[k].trim())));
  if (!Object.keys(fill).length) return {};
  const done = changeYou(home, fill);
  return done.error ? {} : fill;
}

/** runsOn(): the model a background run would use (routes/last-model.mjs runsOnFor), for the card's cost line. */
export function createUnderstandRoutes({ home, engine, readJson, runsOn = () => null }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/applications/understand' || req.method !== 'POST') return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      let body;
      try { body = await readJson(req); } catch { return json(400, { ok: false, error: 'That was not a question.' }); }
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text) return json(400, { ok: false, error: 'Type what you are after first.' });
      if (text.length > MAX_TEXT) return json(400, { ok: false, error: `That is longer than ${MAX_TEXT} characters; say it in fewer words.` });
      if (body.answers !== undefined && !Array.isArray(body.answers)) return json(400, { ok: false, error: 'The answers must be a list.' });
      const answers = (body.answers ?? []).slice(0, MAX_ANSWERS).map(a => ({ question: words(a?.question, 200), answer: words(a?.answer, 200), field: KEYS.includes(a?.field) ? a.field : '' })).filter(a => a.question && a.answer);
      // An answer to the card's question goes to the field it named before the model reads the profile.
      const answered = fillEmpty(home, Object.fromEntries(answers.filter(a => a.field).map(a => [a.field, a.answer])));
      let answer;
      try {
        answer = await engine.talk({ provider: body.provider, model: body.model, system: UNDERSTAND_RULE, message: understandInput({ text, you: readYou(home), answers }) });
      } catch (e) {
        return json(502, { ok: false, error: `The model did not answer: ${e.message}` });
      }
      const understood = parseUnderstood(answer);
      if (!understood) return json(502, { ok: false, error: "The model's answer could not be read. Try again, or pick another model." });
      const saved = { ...answered, ...fillEmpty(home, understood.learned) };
      // A road runs in the background on the model last chatted with, as every research run does; the card names that one.
      return json(200, { ok: true, understood: { ...understood, saved }, model: body.model ?? '', runsOn: runsOn()?.model ?? '' });
    },
  };
}
