// ─────────────────────────────────────────────────────────────────────────────
// MakePicture, MakeVideo, MakeSpeech in every chat: an OpenCode plugin
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's three tools (its src/tools/Make*Tool), rebuilt on OpenCode's
// plugin API over the same engines (golaam/engines, copied from the old
// Golaam). Kept as they were: the names (the page draws their steps), the
// descriptions, the inputs, and the rules for asking:
//   - "list" never asks;
//   - an engine that is not connected never asks: the call says what is missing;
//   - a free engine goes ahead; a paid one asks first (every video engine is
//     paid). The question goes through OpenCode's permission ask, so the
//     Mode picker answers it (Bypass yes, Never ask no, otherwise the card);
//   - saving outside golaam-next's own folders asks the way a file write does.
// The reply lists every saved file: that is how the page shows it inline.
// In a chat off the record (golaam/memory/off-record.mjs; board "Off the record"
// v3, T7a) what it makes stays, but none of the chat's words with it: a plain
// name, no note beside it (context.offRecord, set here and by Claude on the plan).
// A tool is offered only when an engine of its kind is connected (the user,
// 2026-10-13: the three cost ~1.5k tokens a message), as search.mjs does: read
// when OpenCode starts, and a saved or removed engine key starts it again
// (MEDIA_KEY_NAMES, web-ui/server.js restartsEngine).
//
// Inputs are zod 4.1.8, OpenCode's own version (this folder's package.json),
// so optional inputs stay optional (plain JSON inputs would all be required).
// ─────────────────────────────────────────────────────────────────────────────

import { homedir } from 'node:os';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { basename, extname, isAbsolute, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import {
  PICTURE_ENGINES, PICTURE_SHAPES, describePictureEnginesLive, formatPictureEngines, hasConnectedPictureEngine, isPictureEngineConnected, makePictures, pictureEngine, resolvePictureEngine,
} from '../engines/pictureEngines.ts';
import {
  VIDEO_ENGINES, VIDEO_SHAPES, clipSeconds, describeVideoEngines, formatVideoEngines, hasConnectedVideoEngine, isVideoEngineConnected, makeVideo, resolveVideoEngine, videoEngine,
} from '../engines/videoEngines.ts';
import {
  VOICE_ENGINES, describeVoiceEngines, formatVoiceEngines, hasConnectedVoiceEngine, isVoiceEngineConnected, makeSpeech, resolveVoiceEngine,
} from '../engines/voiceEngines.ts';
import { getConfigHomeDir } from '../engines/home.ts';
import { canListen, LISTEN_ENGINES, listenTo, resolveListenEngine, saveTranscript } from '../engines/listenEngines.ts';
import { cutByWords, DEFAULT_PAUSES, hasFfmpeg, makeClips, numberedView, readTranscript, SHAPES } from '../engines/wordEdit.ts';
import { createOffRecord } from '../memory/off-record.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The tools an engine can work for now: MakePicture, MakeVideo, MakeSpeech,
 * Listen, in that order. Listen also when Whisper can be set up here (a Python):
 * hearing needs no account (Studio's Edit room, decisions/0004).
 */
export function offeredMedia() {
  return [
    hasConnectedPictureEngine() && 'MakePicture',
    hasConnectedVideoEngine() && 'MakeVideo',
    hasConnectedVoiceEngine() && 'MakeSpeech',
    canListen() && 'Listen',
    canListen() && hasFfmpeg() && 'EditRecording',
    // Packing what was made, where clips can be cut (slice 4e), or pictures made (film R: neither needed).
    ((canListen() && hasFfmpeg()) || hasConnectedPictureEngine()) && 'ReadyToPost',
  ].filter(Boolean);
}

/** Every key that connects an engine: saving or removing one changes which tools are offered. */
export const MEDIA_KEY_NAMES = [...new Set([...PICTURE_ENGINES, ...VIDEO_ENGINES, ...VOICE_ENGINES, ...LISTEN_ENGINES].flatMap(engine => engine.keys))];

/** A save path as the model gave it: ~ expanded, relative to the chat's folder. */
export function savePath(raw, folder) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return undefined;
  const expanded = text === '~' ? homedir() : text.startsWith('~/') || text.startsWith('~\\') ? resolve(homedir(), text.slice(2)) : text;
  return isAbsolute(expanded) ? resolve(expanded) : resolve(folder || process.cwd(), expanded);
}

/** golaam-next's own folders: saving there is what these tools are for. */
export function insideGolaamHome(path) {
  const home = resolve(getConfigHomeDir());
  const abs = resolve(path);
  return abs === home || abs.startsWith(home + sep);
}

/**
 * Ask through OpenCode (the Mode picker answers). `card` is what the page's
 * ask card shows: the tool's name and its inputs, as in the old Golaam.
 * A refusal throws, and the tool call fails with the reason.
 */
async function askToSpend(context, tool, engine, input) {
  await context.ask({
    permission: tool,
    patterns: [engine.id],
    always: [engine.id],
    metadata: { card: { toolName: tool, input } },
  });
}

async function askToSaveOutside(context, target) {
  await context.ask({ permission: 'edit', patterns: [target], always: ['*'], metadata: { filepath: target } });
}

// ── MakePicture ──────────────────────────────────────────────────────────────

export const PICTURE_DESCRIPTION = `Make pictures from a text description and save them as files, using the user's picture engine.

- Describe what should be there, concretely: subject, setting, light, style, camera angle. Engines follow a concrete description far better than a mood.
- shape: square (default), landscape, portrait, wide (16:9, banners) or tall (9:16, stories and reels).
- avoid: things to leave out. Sent where the engine can use it; otherwise the result says it was not.
- Leave engine and model unset unless the user asked for one. Their choice in Settings, or Auto (free engines first), applies.
- action "list" shows which engines are connected, which are free, and which one the next picture will use. Before a paid engine makes anything, say what it costs.
- Golaam-Web shows saved pictures inline. Always tell the user where each file was saved.
- This makes new pictures; it cannot edit an existing photo. For the person's own photos (made beautiful, cleaned, put in a scene, sized), take Studio's road: the studio skill, which uses this only for a scene behind them.`;

export async function runMakePicture(args, context) {
  if (args.action === 'list') {
    const report = await describePictureEnginesLive();
    return formatPictureEngines(report);
  }
  if (!args.prompt?.trim()) throw new Error('Say what the picture should show: prompt is required to make one.');
  if (args.engine && !pictureEngine(args.engine.trim().toLowerCase())) {
    const resolved = resolvePictureEngine({ engine: args.engine });
    throw new Error('error' in resolved ? resolved.error : 'Unknown engine.');
  }
  const target = savePath(args.save_to, context.directory);
  const resolved = resolvePictureEngine({ engine: args.engine, model: args.model });
  if (!('error' in resolved) && isPictureEngineConnected(resolved.engine)) {
    if (!resolved.engine.free) await askToSpend(context, 'MakePicture', resolved.engine, args);
    else if (target && !insideGolaamHome(target)) await askToSaveOutside(context, target);
  }
  const made = await makePictures(
    { prompt: args.prompt, avoid: args.avoid, shape: args.shape, count: args.count, engine: args.engine, model: args.model, saveTo: target },
    { signal: context.abort, sessionId: context.sessionID, offRecord: Boolean(context.offRecord) },
  );
  const who = `${made.engine.label}, ${made.model.label}${made.engine.free ? ' (free)' : ''}`;
  return [`Made ${plural(made.files.length, 'picture')} with ${who}:`, ...made.files, ...(made.notes.length ? ['', ...made.notes] : [])].join('\n');
}

// ── MakeVideo ────────────────────────────────────────────────────────────────

export const VIDEO_DESCRIPTION = `Make a short video from a text description and save it as a file, using the user's video engine.

- Every video engine is paid. Before making one, say what it will cost: action "list" shows each model's price per second. The user is asked before anything is spent.
- Describe the shot concretely: subject, action, setting, light, camera movement. One continuous shot per video; for several shots, make several.
- seconds: how long (default 5). Each model makes only certain lengths; the nearest one is used and the result says so.
- shape: landscape (16:9, default), portrait (9:16, reels and stories) or square.
- audio: true only when the user wants sound; it costs more, and not every model makes it.
- image: a picture on this computer the clip starts from. Only some models take one; action "list" says which.
- Leave engine and model unset unless the user asked for one. Their choice in Settings → Videos, or Auto (the cheapest model), applies.
- Making a video takes one to several minutes. Golaam-Web plays saved videos inline. Always tell the user where the file was saved.`;

export async function runMakeVideo(args, context) {
  if (args.action === 'list') return formatVideoEngines(await describeVideoEngines());
  if (!args.prompt?.trim()) throw new Error('Say what the video should show: prompt is required to make one.');
  if (args.engine && !videoEngine(args.engine.trim().toLowerCase())) {
    const resolved = await resolveVideoEngine({ engine: args.engine });
    throw new Error('error' in resolved ? resolved.error : 'Unknown engine.');
  }
  const target = savePath(args.save_to, context.directory);
  const image = args.image ? savePath(args.image, context.directory) : undefined;
  const resolved = await resolveVideoEngine({ engine: args.engine, model: args.model, fromImage: Boolean(image) });
  // Every video is paid: it asks whenever something can be spent.
  if (!('error' in resolved) && isVideoEngineConnected(resolved.engine)) {
    await askToSpend(context, 'MakeVideo', resolved.engine, { ...args, seconds: clipSeconds(resolved.model, args.seconds ?? 5) });
    if (target && !insideGolaamHome(target)) await askToSaveOutside(context, target);
  }
  const made = await makeVideo(
    { prompt: args.prompt, seconds: args.seconds, shape: args.shape, audio: args.audio, engine: args.engine, model: args.model, ...(image ? { image } : {}), saveTo: target },
    { signal: context.abort, offRecord: Boolean(context.offRecord) },
  );
  const who = `${made.engine.label}, ${made.model.label}`;
  return [`Made a ${made.seconds}-second video with ${who}:`, made.file, ...(made.notes.length ? ['', ...made.notes] : [])].join('\n');
}

// ── MakeSpeech ───────────────────────────────────────────────────────────────

export const SPEECH_DESCRIPTION = `Speak text aloud and save it as an audio file, using the user's voice engine.

- For a voice-over, narration or pronunciation, or whenever the user wants to hear something said.
- text: exactly what should be spoken. Write numbers, symbols and abbreviations the way they are said ("two point five percent", not "2.5%").
- voice: only when the user asked for one, or one clearly fits (action "list" shows each engine's voices). A voice named alone is found on whichever connected engine has it. Otherwise their choice in Settings → Voices, or Auto (free first), applies.
- Leave engine and model unset unless the user asked for one.
- Free engines speak at once; the others ask the user first.
- Always tell the user where the file was saved. Golaam-Web plays it inline.`;

export async function runMakeSpeech(args, context) {
  if (args.action === 'list') return formatVoiceEngines(await describeVoiceEngines());
  if (!args.text?.trim()) throw new Error('Say what to speak: text is required.');
  const target = savePath(args.save_to, context.directory);
  const resolved = await resolveVoiceEngine({ engine: args.engine, model: args.model, voice: args.voice });
  if (!('error' in resolved) && isVoiceEngineConnected(resolved.engine)) {
    if (!resolved.engine.free) await askToSpend(context, 'MakeSpeech', resolved.engine, args);
    else if (target && !insideGolaamHome(target)) await askToSaveOutside(context, target);
  }
  const made = await makeSpeech({ text: args.text, voice: args.voice, engine: args.engine, model: args.model, saveTo: target }, { signal: context.abort, offRecord: Boolean(context.offRecord) });
  const who = `${made.engine.label}, ${made.model.label}, voice ${made.voice.label}`;
  const length = made.seconds !== undefined ? `${made.seconds} seconds of speech` : 'speech';
  return [`Spoke it with ${who} (${length}):`, made.file, ...(made.notes.length ? ['', ...made.notes] : [])].join('\n');
}

// ── Listen ───────────────────────────────────────────────────────────────────

export const LISTEN_DESCRIPTION = `Listen to a recording on this computer (video or audio) and write down what is said, every word with its time. Saves name.words.json and captions (name.srt, name.vtt).
- For editing footage by its words, captions, subtitles, finding a moment, notes or quotes from an interview.
- language: only when known (a code like en, bn, ja); otherwise it is heard.
- names: names and words it should expect (the creator's name, a product, people), so they are heard right.
- Leave engine unset: Whisper on this computer (free, nothing uploaded; set up once on first use), else a connected service.
- Always tell the user where the files were saved.`;

export async function runListen(args, context) {
  const file = savePath(args.file, context.directory);
  if (!file) throw new Error('Say which recording to listen to: file is required.');
  const folder = savePath(args.save_to, context.directory) ?? resolve(context.directory || process.cwd(), 'transcripts');
  const resolved = resolveListenEngine({ engine: args.engine, model: args.model });
  if ('error' in resolved) throw new Error(resolved.error);
  if (!insideGolaamHome(folder)) await askToSaveOutside(context, folder);
  const heard = await listenTo(file, { engine: args.engine, model: args.model, language: args.language, names: args.names }, undefined, resolved);
  const saved = await saveTranscript(heard.transcript, folder);
  const { transcript } = heard;
  const minutes = Math.floor(transcript.duration / 60);
  const length = `${minutes ? `${minutes} min ` : ''}${Math.round(transcript.duration % 60)} s`;
  return [
    `Heard ${length}${transcript.language ? ` (${transcript.language})` : ''} with ${heard.engine.label}: ${plural(transcript.words.length, 'word')}.`,
    'Saved:',
    saved.words,
    saved.srt,
    saved.vtt,
    ...(heard.notes.length ? ['', ...heard.notes] : []),
  ].join('\n');
}

// ── EditRecording ────────────────────────────────────────────────────────────

export const EDIT_DESCRIPTION = `Edit a recording (video or audio) by its words: cut fillers, false starts, repeats, mistakes, in any language; long silences are shortened by themselves. Makes a new file; the original is never changed.
1. Listen to it first (that saves name.words.json).
2. action "words": its words, numbered, a page at a time (from: a time in seconds).
3. action "cut": cuts as word numbers {from, to}, both included. pause: the longest silence kept, in seconds.
4. action "clips": short clips of the best moments, each {from, to} (cuts inside allowed, a title, why it holds people), in a shape: tall (9:16, default), portrait (4:5), square or wide.
- captions: "file" (the default for cut), "burn" (the default for clips) or "none".
- Tell the user what was cut, the new length, and where the file is.`;

/** The transcript Listen saved for this recording: the one given, or transcripts/name.words.json in the chat's folder. */
function transcriptFor(args, folder) {
  if (args.transcript) return savePath(args.transcript, folder);
  const file = savePath(args.file, folder);
  const stem = file ? basename(file, extname(file)) : '';
  for (const place of [join(folder || process.cwd(), 'transcripts'), file ? join(file, '..', 'transcripts') : null].filter(Boolean)) {
    const path = join(place, `${stem}.words.json`);
    if (existsSync(path)) return path;
  }
  return undefined;
}

const clockOf = seconds => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

export async function runEditRecording(args, context) {
  const file = savePath(args.file, context.directory);
  if (!file) throw new Error('Say which recording to edit: file is required.');
  const transcriptPath = transcriptFor(args, context.directory);
  if (!transcriptPath || !existsSync(transcriptPath)) throw new Error(`There are no words for ${basename(file)} yet: listen to it first (Listen), then edit.`);
  const transcript = await readTranscript(transcriptPath);
  if ((args.action ?? 'words') === 'words') {
    const page = numberedView(transcript, { from: args.from ?? 0, count: args.count ?? 300 });
    if (!page.text) return `No words after ${clockOf(args.from ?? 0)}; the recording has ${transcript.words.length} words.`;
    const at = transcript.words[page.last]?.end ?? 0;
    return [
      `Words #${page.first} to #${page.last} of ${transcript.words.length} (${clockOf(transcript.words[page.first].start)} to ${clockOf(at)}):`,
      page.text,
      ...(page.more ? ['', `More: action "words" with from ${Math.floor(at)}.`] : []),
    ].join('\n');
  }
  const cuts = Array.isArray(args.cuts) ? args.cuts : [];
  const folder = savePath(args.save_to, context.directory) ?? resolve(context.directory || process.cwd(), args.action === 'clips' ? 'clips' : 'edits');
  if (!insideGolaamHome(folder)) await askToSaveOutside(context, folder);
  if (args.action === 'clips') {
    const made = await makeClips({ file, transcript, clips: Array.isArray(args.clips) ? args.clips : [], shape: args.shape ?? 'tall', captions: args.captions ?? 'burn', clean: args.clean_sound === true, folder });
    return [
      `Made ${plural(made.length, 'clip')}, ${args.shape ?? 'tall'} (the original is unchanged):`,
      ...made.map(clip => `${clip.file}  (${clockOf(clip.seconds)}${clip.title ? `, ${clip.title}` : ''})`),
      ...[...new Set(made.flatMap(clip => clip.notes))].flatMap((note, i) => (i === 0 ? ['', note] : [note])),
    ].join('\n');
  }
  const maxPause = typeof args.pause === 'number' && args.pause > 0 ? args.pause : DEFAULT_PAUSES.maxPause;
  const done = await cutByWords({ file, transcript, cuts, pauses: { maxPause, keepPause: Math.min(DEFAULT_PAUSES.keepPause, maxPause) }, captions: args.captions ?? 'file', clean: args.clean_sound === true, folder });
  return [
    `Cut ${plural(done.cutWords, 'word')} and shortened ${plural(done.shortenedPauses, 'silence')}: ${clockOf(done.before)} → ${clockOf(done.after)}.`,
    'Saved (the original is unchanged):',
    done.file,
    ...(args.captions === 'none' ? [] : [done.captions]),
    done.editList,
    ...(done.notes.length ? ['', ...done.notes] : []),
  ].join('\n');
}

// ── the plugin ───────────────────────────────────────────────────────────────

const engineArgs = {
  engine: z.string().optional().describe('Only when the user asked for a particular engine'),
  model: z.string().optional().describe('Only when the user asked for a particular model'),
};

/** Each tool's inputs: here and for Claude on the plan (providers/claude-plan). */
export const PICTURE_ARGS = {
  action: z.enum(['make', 'list']).optional().describe('"make" (the default) makes pictures; "list" shows the picture engines'),
  prompt: z.string().optional().describe('What the picture shows. Required to make one.'),
  avoid: z.string().optional().describe('Things to leave out of the picture'),
  shape: z.enum(PICTURE_SHAPES).optional().describe('square (default), landscape, portrait, wide (16:9) or tall (9:16)'),
  count: z.number().int().min(1).max(4).optional().describe('How many to make, 1 to 4 (default 1)'),
  ...engineArgs,
  save_to: z.string().optional().describe("A file or folder to save into. Default: Golaam's pictures folder"),
};
export const VIDEO_ARGS = {
  action: z.enum(['make', 'list']).optional().describe('"make" (the default) makes a video; "list" shows the video engines, models and prices'),
  prompt: z.string().optional().describe('What the video shows. Required to make one.'),
  seconds: z.number().int().min(1).max(30).optional().describe('How long, in seconds (default 5)'),
  shape: z.enum(VIDEO_SHAPES).optional().describe('landscape (16:9, default), portrait (9:16) or square'),
  audio: z.boolean().optional().describe('Make sound too (costs more). Default: silent'),
  image: z.string().optional().describe('A picture on this computer the clip starts from (PNG, JPEG or WebP). Only some models take one.'),
  ...engineArgs,
  save_to: z.string().optional().describe("A file or folder to save into. Default: Golaam's videos folder"),
};
export const SPEECH_ARGS = {
  action: z.enum(['make', 'list']).optional().describe('"make" (the default) speaks the text; "list" shows the voice engines, models and voices'),
  text: z.string().optional().describe('What to say, exactly as it should be spoken. Required to speak.'),
  voice: z.string().optional().describe('A voice by name, only when the user asked for one or one clearly fits'),
  ...engineArgs,
  save_to: z.string().optional().describe("A file or folder to save into. Default: Golaam's audio folder"),
};
export const LISTEN_ARGS = {
  file: z.string().describe('The recording: a video or audio file on this computer'),
  language: z.string().optional().describe('Only when known: a language code, like en, bn or ja'),
  names: z.string().optional().describe('Names and words to expect, comma separated: the creator, products, people'),
  ...engineArgs,
  save_to: z.string().optional().describe("A folder for the transcript and captions. Default: the chat's folder, transcripts/"),
};

export const EDIT_ARGS = {
  action: z.enum(['words', 'cut', 'clips']).optional().describe('"words" (the default) reads the numbered words; "cut" makes the edit; "clips" makes short clips'),
  file: z.string().describe('The recording: a video or audio file on this computer'),
  transcript: z.string().optional().describe("Its name.words.json, when it is not in the chat's transcripts/ folder"),
  from: z.number().min(0).optional().describe('words: start at this time, in seconds'),
  count: z.number().int().min(20).max(600).optional().describe('words: how many (default 300)'),
  cuts: z.array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) })).optional().describe('cut: word numbers to remove, both included'),
  pause: z.number().min(0.2).max(5).optional().describe('cut: the longest silence to keep, in seconds (default 0.7)'),
  clips: z.array(z.object({
    from: z.number().int().min(0),
    to: z.number().int().min(0),
    cuts: z.array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) })).optional(),
    title: z.string().optional(),
    why: z.string().optional(),
  })).max(12).optional().describe('clips: the moments, as word numbers, each with optional small cuts, a title, and why it holds people'),
  shape: z.enum(Object.keys(SHAPES)).optional().describe('clips: tall (9:16, default), portrait (4:5), square or wide (16:9)'),
  captions: z.enum(['file', 'burn', 'none']).optional().describe('cut and clips: captions as a file, burned in, or none'),
  clean_sound: z.boolean().optional().describe('cut and clips: lower steady background noise and even the loudness'),
  save_to: z.string().optional().describe("cut and clips: a folder. Default: the chat's folder, edits/ or clips/"),
};

// ── ReadyToPost ──────────────────────────────────────────────────────────────
// Slice 4e (decisions/0004; the user, 2026-11-21: "one sentence in, finished
// posts out"). The model makes the pieces with the tools it has (clips by shape,
// covers by MakePicture, the words in the person's voice); this tool only
// records them as a kit, kits/<name>.kit.json in the chat's folder, which Studio
// shows (the project's Kit tab, Ready to post). Nothing is posted: the person
// sends it (their phone, Copy), always.

export const KIT_DESCRIPTION = `Save what is ready to post for one finished video or picture, so the person sees it in Studio (the project's Kit tab) and can send it to their phone. Nothing is posted.
First make the pieces with the other tools: the shapes asked for (EditRecording clips: tall, portrait, square or wide), one to three covers to test (MakePicture). Then write, in the person's own voice as Studio's shop profile says (studio/brand/01-shop-profile.md in Golaam's home: its words, what never to claim, and hashtags only as many as it says): titles to test, a short caption, a longer description (chapters when long), hashtags, alt text for each picture, and the sponsor when it is paid. By shape and by what the person asked, never by a platform's name. Then save it here.`;

export const KIT_ARGS = {
  for: z.string().describe('The finished video or picture this kit is for'),
  files: z.array(z.object({ file: z.string(), shape: z.enum(['tall', 'portrait', 'square', 'wide']).optional(), note: z.string().optional() })).max(12).optional().describe('Each file to post, with its shape'),
  covers: z.array(z.string()).max(3).optional().describe('Covers to test (pictures)'),
  titles: z.array(z.string()).max(5).optional(),
  caption: z.string().optional().describe('A short caption'),
  description: z.string().optional().describe('A longer description'),
  hashtags: z.array(z.string()).max(30).optional(),
  alt: z.array(z.object({ file: z.string(), text: z.string() })).optional().describe('Alt text for each picture'),
  sponsor: z.string().optional().describe('Who paid for it, said plainly; leave out when nobody did'),
};

/** The kit as saved: every file resolved in the chat's folder and there, or refused by name. */
export function kitOf(args, folder, exists = existsSync) {
  const at = raw => {
    const path = savePath(raw, folder);
    if (!path || !exists(path)) throw new Error(`There is no file at ${raw}: make it first, then save the kit.`);
    return path;
  };
  const text = v => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
  return {
    version: 1,
    for: at(args.for),
    made: new Date().toISOString(),
    files: (args.files ?? []).map(f => ({ path: at(f.file), ...(f.shape ? { shape: f.shape } : {}), ...(text(f.note) ? { note: text(f.note) } : {}) })),
    covers: (args.covers ?? []).map(at),
    titles: (args.titles ?? []).map(text).filter(Boolean),
    ...(text(args.caption) ? { caption: text(args.caption) } : {}),
    ...(text(args.description) ? { description: text(args.description) } : {}),
    hashtags: (args.hashtags ?? []).map(text).filter(Boolean),
    alt: (args.alt ?? []).map(a => ({ path: at(a.file), text: text(a.text) ?? '' })).filter(a => a.text),
    ...(text(args.sponsor) ? { sponsor: text(args.sponsor) } : {}),
  };
}

export async function runReadyToPost(args, context) {
  const folder = resolve(context.directory || process.cwd());
  const kit = kitOf(args, folder);
  const kits = join(folder, 'kits');
  if (!insideGolaamHome(kits)) await askToSaveOutside(context, kits);
  mkdirSync(kits, { recursive: true });
  const name = `${basename(kit.for).replace(/\.[^.]+$/, '')}.kit.json`;
  writeFileSync(join(kits, name), JSON.stringify(kit, null, 1), 'utf8');
  const parts = [
    kit.files.length ? plural(kit.files.length, 'file') : '',
    kit.covers.length ? plural(kit.covers.length, 'cover') : '',
    kit.titles.length ? plural(kit.titles.length, 'title') : '',
    kit.caption ? 'a caption' : '',
  ].filter(Boolean).join(', ');
  return `Saved what is ready to post for ${basename(kit.for)}${parts ? ` (${parts})` : ''}: in Studio, this project's Kit tab. Nothing was posted; the person sends it.`;
}

export default {
  id: 'golaam-media',
  async server(input, options = {}) {
    // Off the record: the chat, or one above it (a helper's parent), is on the list.
    const home = typeof options.home === 'string' && options.home ? options.home : getConfigHomeDir();
    const offRecord = createOffRecord({ home });
    const parentOf = async id => (await input?.client?.session?.get({ path: { id } }))?.data?.parentID ?? null;
    const told = run => async (args, context) => run(args, { ...context, offRecord: await offRecord.isOff(context?.sessionID, parentOf).catch(() => false) });
    const all = {
      MakePicture: { description: PICTURE_DESCRIPTION, args: PICTURE_ARGS, execute: told(runMakePicture) },
      MakeVideo: { description: VIDEO_DESCRIPTION, args: VIDEO_ARGS, execute: told(runMakeVideo) },
      MakeSpeech: { description: SPEECH_DESCRIPTION, args: SPEECH_ARGS, execute: told(runMakeSpeech) },
      Listen: { description: LISTEN_DESCRIPTION, args: LISTEN_ARGS, execute: told(runListen) },
      EditRecording: { description: EDIT_DESCRIPTION, args: EDIT_ARGS, execute: told(runEditRecording) },
      ReadyToPost: { description: KIT_DESCRIPTION, args: KIT_ARGS, execute: told(runReadyToPost) },
    };
    const offered = offeredMedia();
    return offered.length ? { tool: Object.fromEntries(offered.map(name => [name, all[name]])) } : {};
  },
};
