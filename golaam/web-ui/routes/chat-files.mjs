// ─────────────────────────────────────────────────────────────────────────────
// /files: the files in this chat (board "Batch 2, drawn", E; E1a)
// ─────────────────────────────────────────────────────────────────────────────
// Every file this chat read, was given or changed, newest first, read from the
// chat itself: the engine's tool calls (read, edit, write, apply_patch), the
// page's attachments (the lead routes/chat.mjs writes) and the terminal's
// (OpenCode's file parts). Files touched only before the last tidy-up are
// marked: the model now has only a summary of them.
//   GET  /api/chat-files?chat=…  (or session=…&directory=…)  → { ok, files }
//   POST /api/chat-files/open { chat|session, directory, path, action: open|reveal }
// Open takes only a path on this chat's list, rebuilt here, never one a request
// makes up; how it opens (and never a program) is open-on-computer.mjs, the one
// way Activity's files open too. Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bodyParams, chatSession } from './chat-session.mjs';
import { canOpen, openOnComputer } from './open-on-computer.mjs';
import { parseFilled } from '../public/sections/form-fill.mjs';
import { parseMade } from '../public/sections/made-document.mjs';

/** How the page tells the model about its attachments (routes/chat.mjs). */
export const ATTACH_LEAD = 'The user attached these file(s) — use the Read tool to view their contents:';

const RANK = { read: 1, given: 2, changed: 3 };
const DOCUMENT = new Set(['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.odt']);
const lines = text => (typeof text === 'string' && text ? text.split(/\r?\n/).length : 0);

function fromUrl(url) {
  try { return url?.startsWith('file:') ? fileURLToPath(url) : null; } catch { return null; }
}

/** What a part says about files: [{ path, name, how, additions, deletions, note }]. */
function touches(part) {
  if (part?.type === 'text' && !part.synthetic && part.text?.startsWith(ATTACH_LEAD)) {
    const [list] = part.text.slice(ATTACH_LEAD.length).replace(/^\r?\n/, '').split(/\r?\n\r?\n/);
    return list.split(/\r?\n/).filter(Boolean).map(p => ({ path: p.trim(), how: 'given' }));
  }
  if (part?.type === 'file') {
    const file = fromUrl(part.url);
    if (file || part.filename) return [{ path: file, name: part.filename, how: 'given' }];
    return [];
  }
  if (part?.type !== 'tool' || part.state?.status !== 'completed') return [];
  const { input = {}, metadata = {}, output = '' } = part.state;
  if (part.tool === 'read' && input.filePath) {
    const doc = DOCUMENT.has(path.extname(input.filePath).toLowerCase()) && String(output).includes('<content>');
    return [{ path: input.filePath, how: 'read', note: doc ? 'as text' : undefined }];
  }
  if (part.tool === 'edit' && input.filePath) {
    return [{ path: input.filePath, how: 'changed', additions: metadata.filediff?.additions ?? 0, deletions: metadata.filediff?.deletions ?? 0 }];
  }
  if (part.tool === 'write' && (metadata.filepath || input.filePath)) {
    const fresh = metadata.exists === false;
    return [{ path: metadata.filepath || input.filePath, how: 'changed', additions: fresh ? lines(input.content) : 0, deletions: 0, note: fresh ? 'new' : undefined }];
  }
  // A file a Golaam tool made (metadata.made: FillPdfForm's filled copy, board 5.2; MakeDocument's files, step 8).
  if (Array.isArray(metadata.made)) return metadata.made.filter(p => typeof p === 'string' && p).map(p => ({ path: p, how: 'changed', note: 'new' }));
  // Claude on the plan runs them as its own tools, with no metadata: the same files, read from their answer.
  const own = String(part.tool ?? '').replace(/^mcp__golaam__/, '');
  if (own === 'MakeDocument' || own === 'FillPdfForm') {
    const files = own === 'MakeDocument' ? parseMade(output)?.files ?? [] : [parseFilled(output)?.file].filter(Boolean);
    return files.map(p => ({ path: p, how: 'changed', note: 'new' }));
  }
  if (part.tool === 'apply_patch' && Array.isArray(metadata.files)) {
    return metadata.files.map(f => ({ path: f.movePath ?? f.filePath, how: 'changed', additions: f.additions ?? 0, deletions: f.deletions ?? 0, note: f.type === 'add' ? 'new' : f.type === 'delete' ? 'deleted' : undefined }));
  }
  return [];
}

/** "src/app.ts" inside the chat's folder, "~/…" in your home, else the whole path. */
function shownAs(file, { directory, home }) {
  for (const [base, lead] of [[directory, ''], [home, '~/']]) {
    if (!base) continue;
    const rel = path.relative(base, file);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return lead + rel.split(path.sep).join('/');
  }
  return file;
}

/** The chat's files, newest first (board "Batch 2, drawn", E). */
export function filesOf(messages, { directory, home = os.homedir() } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const tidied = list.findLastIndex(m => (m.parts ?? []).some(p => p?.type === 'compaction'));
  const byKey = new Map();
  list.forEach((m, index) => {
    const when = m.info?.time?.created ?? 0;
    for (const part of m.parts ?? []) {
      for (const t of touches(part)) {
        const file = t.path ? path.resolve(directory ?? '', t.path) : null;
        const key = file ? (process.platform === 'win32' ? file.toLowerCase() : file) : `name:${t.name}`;
        const row = byKey.get(key) ?? { path: file, shown: file ? shownAs(file, { directory, home }) : t.name, how: t.how, additions: 0, deletions: 0, note: undefined, old: true, at: 0, canOpen: Boolean(file) && canOpen(file) };
        if (RANK[t.how] > RANK[row.how]) row.how = t.how;
        row.additions += t.additions ?? 0;
        row.deletions += t.deletions ?? 0;
        if (t.note) row.note = t.note;
        if (index > tidied) row.old = false;
        row.at = Math.max(row.at, when);
        byKey.set(key, row);
      }
    }
  });
  return [...byKey.values()].sort((a, b) => b.at - a.at || Number(a.old) - Number(b.old));
}

export function createChatFilesRoutes({ engine, readJson, home = os.homedir(), open = openOnComputer }) {
  async function filesFor(session) {
    const messages = await engine.request(`/session/${session.sessionID}/message`, { directory: session.directory });
    return filesOf(messages, { directory: session.directory, home });
  }

  return {
    async handle(req, res, url) {
      const list = url.pathname === '/api/chat-files' && req.method === 'GET';
      const opening = url.pathname === '/api/chat-files/open' && req.method === 'POST';
      if (!list && !opening) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      try {
        const body = opening ? await readJson(req).catch(() => ({})) : null;
        const session = chatSession(engine, opening ? bodyParams(body) : url.searchParams);
        if (session === undefined) return json(400, { ok: false, error: 'Name a chat or a session.' });
        if (session === null) return list ? json(200, { ok: true, files: [] }) : json(404, { ok: false, error: 'No such chat.' });
        const files = await filesFor(session);
        if (list) return json(200, { ok: true, files });
        const file = files.find(f => f.path && f.path === body?.path);
        if (!file) return json(400, { ok: false, error: 'That file is not one this chat touched.' });
        if (!fs.statSync(file.path, { throwIfNoEntry: false })?.isFile()) return json(404, { ok: false, error: 'That file is no longer there.' });
        const answer = await open(file.path, { reveal: body.action === 'reveal' });
        return json(answer.ok ? 200 : 400, answer);
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not read this chat's files: ${err?.message ?? err}` });
      }
    },
  };
}
