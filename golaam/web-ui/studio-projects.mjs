// ─────────────────────────────────────────────────────────────────────────────
// Studio's projects: one piece of work each, a folder in Studio's own folder
// ─────────────────────────────────────────────────────────────────────────────
// decisions/0004, board 3 (decision B): a project is Golaam's chat with its
// folder, and the work beside it. So a project is a folder,
// <home>/studio/work/<name>, registered as a workspace (routes/workspaces.mjs):
// its chat works inside it, and everything Golaam makes for it lands there.
// studio/work is the folder /studio-video and /studio-short already make one
// video's work in (footage/, video/, renders/, CREDITS.md), and /studio-outcome
// reads: one folder for Studio's work, never a second (each of those older
// folders is a project too, named after its folder).
// What is in a project is read from the folder itself, never kept twice:
//   footage      any video or audio the creator brought, and stock clips in
//                footage/ (anywhere but below)
//   transcripts/ name.words.json, from Listen
//   edits/       name (edit N).mp4, from EditRecording cut
//   clips/       name (clip N).mp4, from EditRecording clips
//   renders/     <job>/output.mp4, a finished /studio-video or /studio-short
//   video/       a render's working files (its voice, its subtitles): not shown
//   pictures     anything Golaam drew, composed or sized here (film R, 2026-11-27):
//                every picture in the folder but the creator's footage/ and
//                Studio's working folders (cutout/, work/: /studio's batch
//                layout); one in a final/ folder passed /studio's check
// Each edit's and clip's .edit.json says what it was made from and how.
// Made (the chats popover) lists the edits, clips and renders of every project
// beside the pictures, videos and voices (madeByEditing; routes/files.mjs), and
// the edits and clips of ordinary chats, which work in Golaam's own folder
// <home>/workspace (routes/workspaces.mjs defaultWorkspaceDir).
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { readRenderJob } from '../src/skills/bundled/studio/renderJobs.mjs';

export const PROJECT_FILE = 'project.json';
const SKIPPED_FOLDERS = new Set(['transcripts', 'video']);
const MEDIA = /\.(mp4|mov|m4v|mkv|webm|avi|mp3|m4a|wav|aac|ogg|opus|flac)$/i;
const AUDIO = /\.(mp3|m4a|wav|aac|ogg|opus|flac)$/i;
const PICTURE = /\.(png|jpe?g|webp|gif)$/i;
/** Studio's working folders for pictures, at any depth: a cut-out, a draft before sizing. */
const PICTURE_WORK = new Set(['cutout', 'work']);

export const projectsDir = home => path.join(home, 'studio', 'work');
/** Where an ordinary chat works ("Working in Golaam"): Golaam's own folder. */
export const chatsDir = home => path.join(home, 'workspace');

/** A folder name from a project's name, in any script; something always comes out. */
export function slugOf(name) {
  const slug = String(name ?? '')
    .normalize('NFKC')
    .toLowerCase()
    // Letters, digits AND combining marks: Bengali's or Hindi's vowel signs are marks (\p{M}).
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || 'project';
}

/** Is `target` really inside `folder` (no ../ out, no other drive)? */
export function isInside(target, folder) {
  const rel = path.relative(path.resolve(folder), path.resolve(target));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function readProject(dir) {
  try {
    const data = JSON.parse(await fsp.readFile(path.join(dir, PROJECT_FILE), 'utf8'));
    if (data && typeof data.name === 'string') return data;
  } catch { /* none: an older folder, below */ }
  // A folder /studio-video or /studio-short made before projects existed: a
  // project all the same, named after its folder, with no chat of its own yet.
  try {
    const stat = await fsp.stat(dir);
    return stat.isDirectory() ? { version: 1, name: path.basename(dir), created: stat.birthtimeMs || stat.mtimeMs, workspaceId: null } : null;
  } catch {
    return null;
  }
}

/**
 * A new project: its folder (a free name), project.json, and a workspace so
 * its chat works there. `addWorkspace(path)` is the workspace store's add.
 */
export async function createProject({ home, name, now = Date.now, addWorkspace }) {
  const clean = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!clean) return { error: 'Give the project a name.' };
  const root = projectsDir(home);
  await fsp.mkdir(root, { recursive: true });
  let slug = slugOf(clean);
  for (let n = 2; fs.existsSync(path.join(root, slug)); n++) slug = `${slugOf(clean)}-${n}`;
  const dir = path.join(root, slug);
  await fsp.mkdir(dir, { recursive: true });
  const workspace = addWorkspace ? addWorkspace(dir, clean) : null;
  const project = { version: 1, name: clean, created: now(), workspaceId: workspace?.id ?? null };
  await fsp.writeFile(path.join(dir, PROJECT_FILE), JSON.stringify(project, null, 2), 'utf8');
  return { project: { id: slug, ...project, path: dir } };
}

/**
 * Whether a project's file at `parts` (its path inside the project, by folder) is a picture Golaam
 * made there: not the creator's footage/, not kits/ or a render's, not Studio's working folders.
 */
export function isProjectPicture(parts) {
  if (!PICTURE.test(parts[parts.length - 1] ?? '')) return false;
  if (['footage', 'kits', 'renders', ...SKIPPED_FOLDERS].includes(parts[0])) return false;
  return !parts.slice(0, -1).some(part => PICTURE_WORK.has(part) || part.startsWith('.'));
}

/** Every media file in a project, by what it is. */
async function mediaIn(dir, maxDepth = 3) {
  const found = [];
  async function walk(folder, depth) {
    let entries = [];
    try { entries = await fsp.readdir(folder, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth && !entry.name.startsWith('.')) await walk(full, depth + 1);
        continue;
      }
      const rel = path.relative(dir, full);
      const parts = rel.split(path.sep);
      if (isProjectPicture(parts)) {
        const stat = await fsp.stat(full);
        found.push({ rel: parts.join('/'), name: entry.name, kind: 'picture', size: stat.size, updated: stat.mtimeMs, ...(parts.includes('final') ? { final: true } : {}) });
        continue;
      }
      if (!MEDIA.test(entry.name)) continue;
      const top = parts[0];
      if (SKIPPED_FOLDERS.has(top)) continue;
      let kind = top === 'edits' ? 'edit' : top === 'clips' ? 'clip' : 'footage';
      if (top === 'renders') {
        // Only a finished render's output.mp4: a running one is half written,
        // and the job folder's other files are its workings.
        if (parts.length !== 3 || entry.name !== 'output.mp4') continue;
        const job = await readRenderJob(path.dirname(full)).catch(() => null);
        if (job?.state !== 'done') continue;
        kind = 'render';
      }
      const stat = await fsp.stat(full);
      found.push({ rel: parts.join('/'), name: entry.name, kind, audio: AUDIO.test(entry.name), size: stat.size, updated: stat.mtimeMs, ...(kind === 'render' ? { title: parts[1] } : {}) });
    }
  }
  await walk(dir, 0);
  return found.sort((a, b) => b.updated - a.updated);
}

const stemOf = name => name.replace(/\.[^.]+$/, '');

/** An edit's or a clip's story, from the .edit.json beside it (engines/wordEdit.ts). */
async function tellStory(dir, item) {
  try {
    const made = JSON.parse(await fsp.readFile(path.join(dir, path.dirname(item.rel), `${stemOf(item.name)}.edit.json`), 'utf8'));
    item.from = made.source ? path.basename(made.source) : null;
    // Where its recording is in the project (the Edit room opens it there).
    const rel = made.source ? path.relative(dir, made.source) : '';
    item.fromRel = rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.split(path.sep).join('/') : null;
    if (Array.isArray(made.cuts)) item.cuts = made.cuts;
    if (made.sound) item.sound = made.sound;
    if (made.clip && Number.isInteger(made.clip.from) && Number.isInteger(made.clip.to)) item.range = { from: made.clip.from, to: made.clip.to };
    if (made.clip?.why) item.why = made.clip.why;
    item.seconds = typeof made.after === 'number' ? made.after : null;
    if (made.shape) item.shape = made.shape;
    if (made.clip?.title) item.title = made.clip.title;
    if (made.captions) item.captions = made.captions;
  } catch { /* made by hand, or older: shown without its story */ }
}

/** One project, in full: its media, each with its words and how it was made. */
/**
 * What Golaam packed ready to post in a project (its ReadyToPost tool writes
 * kits/<name>.kit.json; slice 4e). Only files inside Golaam's home are shown:
 * the page plays and sends only those. A kit that cannot be read is skipped.
 */
async function readKits(home, dir) {
  let names = [];
  try { names = (await fsp.readdir(path.join(dir, 'kits'))).filter(n => n.endsWith('.kit.json')); } catch { return []; }
  const ours = p => typeof p === 'string' && isInside(path.resolve(p), path.resolve(home));
  const relOf = p => (isInside(path.resolve(p), dir) ? path.relative(dir, p).split(path.sep).join('/') : null);
  const kits = [];
  for (const name of names.sort()) {
    let kit;
    try { kit = JSON.parse(await fsp.readFile(path.join(dir, 'kits', name), 'utf8')); } catch { continue; }
    if (!kit || !ours(kit.for)) continue;
    const there = p => ours(p) && fs.existsSync(p);
    kits.push({
      name: name.replace(/\.kit\.json$/, ''),
      for: kit.for, forRel: relOf(kit.for), made: kit.made ?? null,
      files: (kit.files ?? []).filter(x => there(x?.path)).map(x => ({ path: x.path, rel: relOf(x.path), ...(x.shape ? { shape: x.shape } : {}), ...(x.note ? { note: x.note } : {}) })),
      covers: (kit.covers ?? []).filter(there),
      titles: Array.isArray(kit.titles) ? kit.titles : [],
      ...(kit.caption ? { caption: kit.caption } : {}),
      ...(kit.description ? { description: kit.description } : {}),
      hashtags: Array.isArray(kit.hashtags) ? kit.hashtags : [],
      alt: (kit.alt ?? []).filter(a => there(a?.path) && a.text),
      ...(kit.sponsor ? { sponsor: kit.sponsor } : {}),
    });
  }
  return kits;
}

export async function readProjectDetail(home, id) {
  const dir = path.join(projectsDir(home), String(id ?? ''));
  if (!isInside(dir, projectsDir(home))) return null;
  const project = await readProject(dir);
  if (!project) return null;
  const media = await mediaIn(dir);
  for (const item of media) {
    const stem = stemOf(item.name);
    const words = path.join(dir, 'transcripts', `${stem}.words.json`);
    item.words = fs.existsSync(words) ? `transcripts/${stem}.words.json` : null;
    if (item.kind === 'edit' || item.kind === 'clip') await tellStory(dir, item);
  }
  return { id: path.basename(dir), ...project, path: dir, media, kits: await readKits(home, dir) };
}

async function everyProject(home) {
  let entries = [];
  try { entries = await fsp.readdir(projectsDir(home), { withFileTypes: true }); } catch { return []; }
  const details = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const detail = await readProjectDetail(home, entry.name);
    if (detail) details.push(detail);
  }
  return details;
}

/** Every project, the most recently worked on first, with what is in each. */
export async function listProjects(home) {
  const projects = [];
  for (const detail of await everyProject(home)) {
    const count = kind => detail.media.filter(m => m.kind === kind).length;
    projects.push({
      id: detail.id,
      name: detail.name,
      workspaceId: detail.workspaceId ?? null,
      created: detail.created ?? 0,
      updated: Math.max(detail.created ?? 0, ...detail.media.map(m => m.updated)),
      footage: count('footage'),
      edits: count('edit'),
      clips: count('clip'),
      renders: count('render'),
      pictures: count('picture'),
      heard: detail.media.filter(m => m.kind === 'footage' && m.words).length,
      path: detail.path,
      latest: detail.media[0] ? { ...detail.media[0], path: path.join(detail.path, ...detail.media[0].rel.split('/')) } : null,
    });
  }
  return projects.sort((a, b) => b.updated - a.updated);
}

const asGalleryItem = (folder, m, project) => m.kind === 'picture' ? {
  path: path.join(folder, ...m.rel.split('/')),
  name: m.name,
  kind: 'picture',
  size: m.size,
  mtime: m.updated,
  made: null,
  ...(project ? { project } : {}),
  story: { how: 'picture', ...(m.final ? { final: true } : {}) },
} : {
  path: path.join(folder, ...m.rel.split('/')),
  name: m.name,
  kind: m.audio ? 'audio' : 'video',
  size: m.size,
  mtime: m.updated,
  made: null,
  ...(project ? { project } : {}),
  story: {
    how: m.kind,
    ...(m.from ? { from: m.from } : {}),
    ...(m.seconds != null ? { seconds: m.seconds } : {}),
    ...(m.shape ? { shape: m.shape } : {}),
    ...(m.title ? { title: m.title } : {}),
    ...(m.captions ? { captions: m.captions } : {}),
    ...(m.sound ? { sound: m.sound } : {}),
    ...(m.why ? { why: m.why } : {}),
  },
};

/**
 * What Golaam made by editing (edits, clips, finished renders) in every project
 * and in ordinary chats' folder, in the gallery's own shape, so Made and
 * Studio's Library are one list. The creator's own footage is theirs, not
 * something Golaam made, and stays out.
 */
export async function madeByEditing(home) {
  const items = [];
  for (const project of await everyProject(home)) {
    for (const m of project.media) {
      if (m.kind !== 'footage') items.push(asGalleryItem(project.path, m, { id: project.id, name: project.name }));
    }
  }
  // Ordinary chats: only their edits/ and clips/, never a walk of the whole
  // folder (it holds whatever a chat worked on).
  const chats = chatsDir(home);
  for (const sub of ['edits', 'clips']) {
    for (const m of await mediaIn(path.join(chats, sub), 0)) {
      m.rel = `${sub}/${m.rel}`;
      m.kind = sub === 'edits' ? 'edit' : 'clip';
      await tellStory(chats, m);
      items.push(asGalleryItem(chats, m, null));
    }
  }
  return items;
}

/**
 * The creator's footage in every project, for Studio's Library: what each is,
 * where, and whether Golaam has heard it (its words' length when it has).
 * Theirs: listed, never deleted from here.
 */
export async function footageInProjects(home) {
  const rows = [];
  for (const project of await everyProject(home)) {
    for (const m of project.media) {
      if (m.kind !== 'footage') continue;
      let seconds = null;
      let words = null;
      if (m.words) {
        try {
          const heard = JSON.parse(await fsp.readFile(path.join(project.path, ...m.words.split('/')), 'utf8'));
          seconds = typeof heard.duration === 'number' ? heard.duration : null;
          words = Array.isArray(heard.words) ? heard.words.length : null;
        } catch { /* unreadable words: shown as heard, without numbers */ }
      }
      rows.push({
        name: m.name, rel: m.rel, path: path.join(project.path, ...m.rel.split('/')),
        audio: m.audio, size: m.size, updated: m.updated,
        project: { id: project.id, name: project.name },
        stock: m.rel.startsWith('footage/'),
        heard: !!m.words, seconds, words,
      });
    }
  }
  return rows.sort((a, b) => b.updated - a.updated);
}

/**
 * The folder a file Golaam made by editing belongs to, or null. Edits and
 * clips: <work>/<project>/(edits|clips)/<file> or <home>/workspace/(edits|clips)/
 * <file>, the only such files Made may delete; with renders, also <work>/<project>/renders/<job>/output.mp4 (shown
 * in its folder; Settings › Storage removes a render). Never the creator's
 * own footage.
 */
export function projectMadeFile(home, abs, { renders = false, pictures = false } = {}) {
  // A picture Golaam made in a project: shown (Made, Ready to post's Show in folder), never deleted
  // from Golaam's side, since a photo the creator copied in looks just the same.
  if (pictures && PICTURE.test(abs) && isInside(abs, projectsDir(home))) {
    const parts = path.relative(projectsDir(home), path.resolve(abs)).split(path.sep);
    return parts.length >= 2 && isProjectPicture(parts.slice(1)) ? path.join(projectsDir(home), parts[0]) : null;
  }
  if (!MEDIA.test(abs)) return null;
  const chats = chatsDir(home);
  if (isInside(abs, chats)) {
    const parts = path.relative(chats, path.resolve(abs)).split(path.sep);
    return parts.length === 2 && (parts[0] === 'edits' || parts[0] === 'clips') ? chats : null;
  }
  const work = projectsDir(home);
  if (!isInside(abs, work)) return null;
  const parts = path.relative(work, path.resolve(abs)).split(path.sep);
  if (parts.length === 3 && (parts[1] === 'edits' || parts[1] === 'clips')) return path.join(work, parts[0]);
  if (renders && parts.length === 4 && parts[1] === 'renders' && parts[3] === 'output.mp4') return path.join(work, parts[0]);
  return null;
}

/** A file named relative to a project, made safe: inside it, and there. */
export function projectFile(home, id, rel) {
  const dir = path.join(projectsDir(home), String(id ?? ''));
  if (!isInside(dir, projectsDir(home))) return null;
  const full = path.resolve(dir, String(rel ?? ''));
  return isInside(full, dir) && fs.existsSync(full) ? full : null;
}
