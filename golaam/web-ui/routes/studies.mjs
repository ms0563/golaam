// ─────────────────────────────────────────────────────────────────────────────
// The study profile (board "Applications: find, check, track", 3.1, step 2a)
// ─────────────────────────────────────────────────────────────────────────────
//   GET /api/studies/you          → { ok, you }
//   PUT /api/studies/you {fields} → { ok, you }   (a field sent empty is removed)
// Its own file, <home>/job-search/studies/you.json: beside Job search's files,
// which stay as they are in this piece (the user's answer 1); no Job search
// command reads, changes or deletes this folder (/reset clears documents/ and
// the profile files by name; /setup reads documents/). Each field is the
// student's own words in any language, kept as typed (trimmed): nothing here
// parses a country, a grade or a language. The fields: public/sections/studies.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore the page's own module, plain JavaScript
import { YOU_FIELDS } from '../public/sections/studies.mjs';

const KEYS = new Set(YOU_FIELDS.map(f => f.key));
const MAX = 200;
// Control characters and text-direction overrides; the joiners some scripts need (U+200C/D) stay.
const BAD = /[\u0000-\u001f\u007f‪-‮⁦-⁩]/;

export const youFile = home => path.join(home, 'job-search', 'studies', 'you.json');

/** The study profile as saved; a missing or broken file is "nothing yet". */
export function readYou(home) {
  try {
    const you = JSON.parse(fs.readFileSync(youFile(home), 'utf8'));
    return you && typeof you === 'object' && !Array.isArray(you) ? you : {};
  } catch {
    return {};
  }
}

/** The profile as a model is given it, one "field: words" line each (the box, a road); '' when empty. */
export function profileText(you) {
  return YOU_FIELDS.map(f => f.key).filter(k => typeof you?.[k] === 'string' && you[k].trim()).map(k => `${k}: ${you[k].trim()}`).join('\n');
}

/** A change to it, checked: { you } or { error }. */
export function changeYou(home, fields, now = Date.now()) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return { error: 'Send the fields to change.' };
  const you = { ...readYou(home) };
  for (const [key, value] of Object.entries(fields)) {
    if (!KEYS.has(key)) continue;
    if (typeof value !== 'string') return { error: `"${key}" must be words.` };
    const words = value.trim();
    if (words.length > MAX) return { error: `"${key}" is longer than ${MAX} characters.` };
    if (BAD.test(words)) return { error: `"${key}" holds a character that cannot be saved.` };
    if (words) you[key] = words;
    else delete you[key];
  }
  you.updated = now;
  const file = youFile(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(you, null, 2));
  fs.renameSync(tmp, file);
  return { you };
}

export function createStudiesRoutes({ home, readJson, now = () => Date.now() }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/studies/you' || !['GET', 'PUT'].includes(req.method)) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      if (req.method === 'GET') return json(200, { ok: true, you: readYou(home) });
      let body;
      try { body = await readJson(req); } catch { return json(400, { ok: false, error: 'That was not a list of fields.' }); }
      const done = changeYou(home, body, now());
      return done.error ? json(400, { ok: false, error: done.error }) : json(200, { ok: true, you: done.you });
    },
  };
}
