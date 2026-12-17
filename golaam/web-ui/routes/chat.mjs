// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's chat: a turn streamed to the page, uploads, a new chat, and stop
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). A turn runs on the engine
// (routes/opencode.mjs), which sends the page its events as they arrive;
// questions the turn parks (routes/approvals.mjs) are answered or cancelled
// when it ends. Covered by chat.test.mjs, against a stand-in engine. The old
// Golaam's warm CLI per tab went with golaam-next's cleanup (2026-10-02).
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import path from 'node:path';
import { runWithFallback } from './fallback.mjs';
import { mergeDeny } from './local-tools.mjs';
import { ATTACH_LEAD } from './chat-files.mjs';
import { ATTACH_MAX_BYTES, tooBigWords } from '../public/sections/uploads.mjs';

/**
 * A multipart/form-data body read as it arrives (break-it M12), never held whole: `start(headers)` for
 * each part (true: its bytes are wanted), `data(chunk)` for its bytes in order, `end()` after each wanted
 * part. Only the last few bytes (a delimiter's length) wait in memory, in case a delimiter is cut in two.
 */
export async function readParts(stream, boundary, { start, data, end }) {
  const first = Buffer.from(boundary);
  const delimiter = Buffer.from(`\r\n${boundary}`);
  let buf = Buffer.alloc(0);
  let state = 'preamble'; // preamble | headers | body | after | done
  let wanted = false;
  const step = async () => {
    for (;;) {
      if (state === 'preamble') {
        const i = buf.indexOf(first);
        if (i < 0) { buf = buf.subarray(Math.max(0, buf.length - first.length)); return; }
        buf = buf.subarray(i + first.length);
        state = 'after';
      } else if (state === 'after') {
        // After a delimiter: "--" ends the form, CRLF starts a part.
        if (buf.length < 2) return;
        if (buf[0] === 0x2d && buf[1] === 0x2d) { state = 'done'; return; }
        buf = buf.subarray(buf[0] === 0x0d && buf[1] === 0x0a ? 2 : 0);
        state = 'headers';
      } else if (state === 'headers') {
        const i = buf.indexOf('\r\n\r\n');
        if (i < 0) {
          if (buf.length > 64 * 1024) throw new Error('A part of the upload has no end to its headers.');
          return;
        }
        wanted = await start(buf.subarray(0, i).toString('utf8'));
        buf = buf.subarray(i + 4);
        state = 'body';
      } else if (state === 'body') {
        const i = buf.indexOf(delimiter);
        if (i < 0) {
          // All but the bytes a delimiter could begin in.
          const keep = Math.min(buf.length, delimiter.length - 1);
          const ready = buf.subarray(0, buf.length - keep);
          if (wanted && ready.length) await data(Buffer.from(ready));
          buf = buf.subarray(buf.length - keep);
          return;
        }
        if (wanted && i) await data(Buffer.from(buf.subarray(0, i)));
        if (wanted) await end();
        wanted = false;
        buf = buf.subarray(i + delimiter.length);
        state = 'after';
      } else {
        return;
      }
    }
  };
  for await (const chunk of stream) {
    if (state === 'done') continue;
    buf = buf.length ? Buffer.concat([buf, chunk]) : Buffer.from(chunk);
    await step();
  }
}

/** What routes() returns for a path that is not one of the chat's. */
const NOT_CHAT = Symbol('not a chat route');

// Break-it H2: an attachment keeps the name it had, in any script or emoji. Only what is unsafe somewhere
// goes: the folders (either slash), control characters, what Windows forbids (<>:"|?*), the direction
// marks that can show "photo\u202Etxt.exe" as "photoexe.txt", a trailing dot or space, a device name
// (CON, NUL...). One spelling (NFC: Mac sends é as e + accent), and at most 200 bytes, cut at whole
// letters, the extension kept. Joiners (ZWJ, ZWNJ) stay: Bengali, Persian and joined emoji need them.
const NAME_BYTES = 200;
const WINDOWS_DEVICES = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

export function uploadName(raw) {
  let name = String(raw).normalize('NFC').split(/[\\/]/).pop()
    .replace(/[\p{Cc}<>:"|?*\u202A-\u202E\u2066-\u2069]/gu, '_')
    .replace(/[. ]+$/, '');
  if (!name.replace(/\./g, '')) return 'file';
  if (WINDOWS_DEVICES.test(name)) name = `_${name}`;
  if (Buffer.byteLength(name) <= NAME_BYTES) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 16 ? name.slice(dot) : '';
  let base = '';
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name.slice(0, name.length - ext.length))) {
    if (Buffer.byteLength(base + segment + ext) > NAME_BYTES) break;
    base += segment;
  }
  return base + ext;
}

export function createChatRoutes({
  // golaam-next: what a chat says by itself when its handed-off work ends (routes/reports.mjs).
  reports = null,
  // Told after a chat turn answered, with its provider and model (server.js: routes/last-model.mjs).
  onModelUsed = null,
  readJson,
  // Optional: the folder a new chat runs in, by workspace ID (routes/workspaces.mjs).
  resolveWorkspace,
  permissionModes: PERMISSION_MODES,
  defaultPermissionMode: DEFAULT_PERMISSION_MODE,
  isValidProviderSelection,
  attachDir: ATTACH_DIR,
  // The most one attached file may be (break-it M12; a test passes a small one).
  uploadMaxBytes = ATTACH_MAX_BYTES,
  liveStreams,
  findImagePaths,
  findVideoPaths,
  findAudioPaths,
  pendingPermissions,
  pendingFallbacks,
  settlePermission,
  settleFallback,
  newClientSessionId,
  isSafeSessionId,
  makeSSE,
  readSessions,
  // OpenCode, the engine every turn runs on (routes/opencode.mjs).
  engine,
  // Optional: the bots (routes/bots.mjs). A message naming a bot runs in its one chat.
  bots = null,
  // Optional: when a model fails (routes/fallback.mjs): { fallback, names, choices }
  // and askFallback (routes/approvals.mjs), the card in this chat.
  fallbackKit = null,
  askFallback = null,
  // Optional: small local models' short tool list (routes/local-tools.mjs):
  // { isLocal(provider), denyFor(message, cwd) }.
  localTools = null,
  // Optional: the page left a chat (routes/off-record.mjs leave): erased when it was off the record.
  leaveChat = null,
}) {
  /**
   * Find one past chat by id, so a resume request can be checked against what
   * actually exists rather than trusted.
   *
   * Reads the same cached page the history panel just drew, so in the ordinary
   * case — pick a chat, send a message — this costs nothing. A chat older than
   * the panel's first page is simply not resumable this way yet; it starts
   * fresh instead of spawning in a directory nobody verified.
   */
  async function findSession(id) {
    if (typeof readSessions !== 'function') return null;
    try {
      const { sessions: rows } = await readSessions(200, 0);
      return (rows ?? []).find(row => row.id === id) ?? null;
    } catch {
      return null;
    }
  }

  // ---------- /api/chat ----------
  async function handleChat(req, res) {
    let body;
    try { body = await readJson(req); }
    catch { res.writeHead(400).end('Bad JSON'); return; }

    let { sessionId, message, model, provider, permissionMode, attachments, resume, workspace, bot, offRecord } = body || {};
    // An unrecognised mode falls back rather than 400s, as the provider does
    // below: a stale value in a long-open tab should not block a message
    // the user has already typed.
    if (!PERMISSION_MODES.includes(permissionMode)) {
      permissionMode = DEFAULT_PERMISSION_MODE;
    }
    if (!message || typeof message !== 'string') {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'message is required' }));
      return;
    }
    if (!sessionId) sessionId = newClientSessionId();
    // A provider the engine does not know, or none: OpenCode's own choice (a
    // stale value in a long-open tab should not block a message already typed).
    // Never a default of the old Golaam's: OpenCode has no "local" provider.
    if (!isValidProviderSelection(provider)) {
      provider = undefined;
      model = undefined;
    }

    // A bot's one chat (routes/bots.mjs): its chat id, its session, its model
    // (else the page's pickers), its persona and what it may not use. Every tab
    // talking to a bot talks in the same chat.
    let botTurn = null;
    if (typeof bot === 'string' && bot) {
      botTurn = bots ? await bots.turnFor(bot, { provider, model }) : null;
      if (!botTurn) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: `There is no bot called ${bot}.` }));
        return;
      }
      sessionId = botTurn.chatId;
      provider = botTurn.provider;
      model = botTurn.model;
    }

    // Inject attachment paths into the user message so the model knows to
    // Read them. The model decides whether to invoke Read; we just surface
    // the paths.
    if (Array.isArray(attachments) && attachments.length > 0) {
      // `ATTACH_DIR + sep`, not a bare prefix test: `startsWith(ATTACH_DIR)`
      // also accepts a sibling whose name merely begins with it (…/attachments-evil),
      // which would hand the model a path outside the upload area to Read.
      const paths = attachments
        .filter(
          a =>
            typeof a === 'string' &&
            path.resolve(a).startsWith(ATTACH_DIR + path.sep),
        )
        .join('\n');
      if (paths) {
        message = `${ATTACH_LEAD}\n${paths}\n\n${message}`;
      }
    }

    const sse = makeSSE(res);
    sse.send('session', { sessionId });

    // Publish this turn's stream so an approval request can reach the tab. Only
    // valid for the duration of the turn — see liveStreams.
    liveStreams.set(sessionId, sse);

    // Closing or reloading the page does not stop the answer (break-it H5, C1): only Stop does
    // (/api/stop, engine.abort, which also holds before the engine has the chat). Come back and the chat
    // shows what it wrote. Nothing aborts this controller now; it stays for the turn's signal.
    const ac = new AbortController();

    // A chat picked from the history panel. The body carries an ID and nothing
    // else — the directory is resolved here, from the session list, because a
    // path taken from a request body would let the page choose where a process
    // starts. An id that is not in the list resumes nothing rather than being
    // passed to OpenCode on trust.
    let resumeTarget;
    if (!botTurn && typeof resume === 'string' && isSafeSessionId(resume)) {
      const known = await findSession(resume);
      if (known) resumeTarget = { id: known.id, cwd: known.cwd ?? undefined };
    }

    // A new chat runs in its workspace, named by ID and resolved here, never
    // by a path from the page. A resumed chat keeps the folder it was held in.
    let cwd;
    if (botTurn) cwd = botTurn.cwd;
    else if (!resumeTarget && resolveWorkspace) {
      const chosen = resolveWorkspace(typeof workspace === 'string' ? workspace : '');
      if (!chosen) {
        sse.send('error', { message: 'That folder is no longer available. Choose another under "Working in".' });
        if (liveStreams.get(sessionId) === sse) liveStreams.delete(sessionId);
        sse.end();
        return;
      }
      cwd = chosen.path;
    }

    // A small local model gets the old Golaam's short tool list, plus a plugin named with @.
    let deny = botTurn?.deny ?? null;
    if (localTools?.isLocal(provider)) {
      const local = await localTools.denyFor(message, resumeTarget?.cwd ?? cwd).catch(() => null);
      if (local) deny = mergeDeny(deny ?? { tools: [], skills: [] }, local);
    }
    await runEngineTurn({
      sse, sessionId, provider, model, message, cwd: resumeTarget?.cwd ?? cwd, ac, permissionMode,
      resume: botTurn ? botTurn.resume : resumeTarget?.id,
      ...(botTurn ? { system: botTurn.system, owner: botTurn.owner } : {}),
      ...(deny ? { deny } : {}),
      // Off the record (board "One Golaam", step 3): asked for on a fresh chat; the engine decides
      // whether it still can be one. Never a bot's one chat.
      ...(offRecord === true && !botTurn ? { offRecord: true } : {}),
      // Kept BEFORE the page's stream ends: what the page does next (a routine
      // for this bot) must find the bot's chat already noted.
      ...(botTurn ? { beforeEnd: turn => (turn?.sessionID ? bots.afterTurn(botTurn.bot.name, { sessionID: turn.sessionID, text: turn.result || undefined }).catch(() => {}) : null) } : {}),
    });
  }

  /** Chats whose user turn is running now: the reports watcher leaves them be. */
  const engineBusy = new Set();

  /**
   * A turn on OpenCode. The engine translates OpenCode's events into the page's
   * as they arrive, and `done` closes it.
   */

  async function runEngineTurn({ sse, sessionId, provider, model, message, cwd, ac, permissionMode, resume, system, deny, owner, beforeEnd, offRecord }) {
    // A report being told in this chat goes first: one turn at a time in a session.
    engineBusy.add(sessionId);
    await reports?.idle(sessionId);
    let sentError = false;
    let turn = null;
    const send = (name, data) => {
      if (name === 'error') sentError = true;
      sse.send(name, data);
    };
    try {
      const args = {
        chatId: sessionId, cwd, provider, model, message, signal: ac.signal, send, mode: permissionMode, resume,
        media: { findImagePaths, findVideoPaths, findAudioPaths },
        ...(system ? { system } : {}), ...(deny ? { deny } : {}), ...(owner ? { owner } : {}), ...(offRecord ? { offRecord } : {}),
      };
      // A model that fails: the user's backups, else the card asks (board "when a model fails").
      turn = fallbackKit
        ? await runWithFallback({ engine, args, fallback: fallbackKit.fallback, pool: fallbackKit.pool, send, names: fallbackKit.names, choices: fallbackKit.choices, ask: askFallback ? info => askFallback(sessionId, info) : null })
        : await engine.runTurn(args);
      if (turn.error && !sentError) send('error', { message: turn.error });
      // The model this chat used: work that runs with nobody there uses it too
      // (routes/last-model.mjs). A backup that answered once is not the user's pick.
      if (!turn.isError && !turn.backup) onModelUsed?.(turn.provider ?? provider, turn.model ?? model);
      send('done', {
        durationMs: turn.durationMs,
        numTurns: turn.numTurns,
        result: turn.result,
        isError: turn.isError,
        // OpenCode prices a turn from its catalogue, free models included (a free
        // NVIDIA turn read $0.0016), so it is not shown as spend yet.
        spend: null,
        model: turn.model,
        // A backup answered this one (board 3: "· backup" under the answer).
        ...(turn.backup ? { backup: true } : {}),
        // Not the provider's first key answered (board "Several keys, compared", B1: "· work key").
        ...(turn.key ? { key: turn.key } : {}),
        // Off the record as the engine holds it (board "One Golaam", step 3).
        ...(turn.offRecord ? { offRecord: true } : {}),
      });
    } catch (err) {
      if (!sentError) send('error', { message: `Golaam's engine: ${err.message}` });
    }
    if (liveStreams.get(sessionId) === sse) liveStreams.delete(sessionId);
    for (const [id, entry] of pendingPermissions) {
      if (entry.sessionId === sessionId) {
        settlePermission(id, { behavior: 'deny', message: 'The turn ended before this was answered.' });
      }
    }
    for (const [id, entry] of pendingFallbacks) {
      if (entry.sessionId === sessionId) settleFallback(id, { kind: 'cancel' });
    }
    await beforeEnd?.(turn);
    sse.end();
    engineBusy.delete(sessionId);
    return turn;
  }

  // ---------- /api/upload ----------
  // Break-it M12: each file goes to disk as it arrives (memory stays flat at any size; a 400 MB file once
  // took the server from 85 to 910 MB), and a file over uploadMaxBytes (1 GB, the user's pick) is refused
  // in words, with nothing of it kept. The page says so before sending one (sections/uploads.mjs).
  async function handleUpload(req, res) {
    const ct = req.headers['content-type'] || '';
    const m = ct.match(/^multipart\/form-data;\s*boundary=(.+)$/i);
    if (!m) { res.writeHead(400).end('multipart/form-data required'); return; }

    const rawSessionId = req.headers['x-session-id']?.toString();
    if (rawSessionId !== undefined && !isSafeSessionId(rawSessionId)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid session id' }));
      return;
    }
    const sessionId = rawSessionId || newClientSessionId();
    const sessionDir = path.join(ATTACH_DIR, sessionId);

    // Belt and braces. isSafeSessionId() already excludes every separator, so
    // this cannot fire today — it is here so that loosening that pattern later
    // (to allow a dot, say) cannot silently reopen the traversal.
    if (!sessionDir.startsWith(ATTACH_DIR + path.sep)) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'invalid session id' }));
      return;
    }
    await fsp.mkdir(sessionDir, { recursive: true });

    const saved = [];
    let current = null; // { file, name, dest, size }
    const finish = async () => {
      if (!current) return;
      const done = current;
      current = null;
      await done.file.close();
      saved.push({ name: done.name, path: done.dest, size: done.size });
    };
    try {
      await readParts(req, `--${m[1]}`, {
        async start(headers) {
          const nameMatch = headers.match(/filename="([^"]+)"/i);
          if (!nameMatch) return false;
          current = { ...(await openNew(sessionDir, uploadName(nameMatch[1]))), size: 0 };
          return true;
        },
        async data(chunk) {
          current.size += chunk.length;
          if (current.size > uploadMaxBytes) throw Object.assign(new Error(tooBigWords(current.name)), { tooBig: true });
          await current.file.write(chunk);
        },
        end: finish,
      });
    } catch (err) {
      // Nothing of a file that did not arrive whole is kept.
      if (current) {
        await current.file.close().catch(() => {});
        await fsp.rm(current.dest, { force: true }).catch(() => {});
        current = null;
      }
      if (!err?.tooBig) throw err;
      res.writeHead(413, { 'Content-Type': 'application/json', Connection: 'close' });
      res.end(JSON.stringify({ error: err.message }));
      // The rest of a refused upload is not read.
      req.destroy?.();
      return;
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ sessionId, files: saved }));
  }

  // A name already in the chat's folder gets " (2)", " (3)", ...: 'wx' only ever makes a new file, so
  // an earlier attachment is never replaced (also where A.txt and a.txt are one file: Windows, Mac).
  async function openNew(dir, name) {
    const dot = name.lastIndexOf('.');
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? name : `${base} (${n})${ext}`;
      const dest = path.join(dir, candidate);
      try {
        return { file: await fsp.open(dest, 'wx'), name: candidate, dest };
      } catch (err) {
        if (err?.code !== 'EEXIST' || n >= 1000) throw err;
      }
    }
  }

  // ---------- /api/new-session ----------
  async function handleNewSession(req, res) {
    const { sessionId } = await readJson(req).catch(() => ({}));
    if (sessionId) {
      // One off the record is erased, with every copy, before the page goes on.
      await leaveChat?.(sessionId).catch(() => {});
      // The tab's next message starts a new OpenCode session; the old one stays a past chat.
      engine.forget(sessionId);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
  }

  // ---------- /api/stop ----------
  /**
   * Cancel the turn in flight for a session: OpenCode aborts it, and the chat
   * stays (stopping loses the turn, not the conversation).
   */
  async function handleStop(req, res) {
    const { sessionId } = await readJson(req).catch(() => ({}));
    const stopped = sessionId ? await engine.abort(sessionId) : false;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, stopped }));
  }

  /**
   * What a chat said by itself since the page last asked: a background task it
   * handed off ended, and it reported (routes/reports.mjs keeps these). Collected
   * once; the page puts each in the conversation as Golaam's message.
   */
  function handleReports(res, url) {
    const id = url.searchParams.get('sessionId') ?? '';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, reports: reports ? reports.take(id) : [] }));
  }

  /** For the reports watcher: whether a user's turn runs in this chat now. */
  function engineTurnRunning(chatId) {
    return engineBusy.has(chatId);
  }

  async function routes(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/chat/reports') {
      return handleReports(res, url);
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') {
      return handleChat(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/upload') {
      return handleUpload(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/new-session') {
      return handleNewSession(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/stop') {
      return handleStop(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/chat/attach') {
      return handleAttach(req, res);
    }
    return NOT_CHAT;
  }

  // ---------- /api/chat/attach ----------
  /**
   * A tab says which of the engine's chats it shows (break-it H5): after a reload, after Golaam restarted,
   * or a chat opened from Past chats. Its page chat id is tied to that chat at once, so /tag, /color, the
   * context bar and the next message all find it (they only knew it after a message this server run). Only
   * a chat in the list (findSession: never a path or a folder from the page).
   */
  async function handleAttach(req, res) {
    const { sessionId, chat } = await readJson(req).catch(() => ({}));
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (!isSafeSessionId(sessionId) || !isSafeSessionId(chat)) return json(400, { ok: false, error: 'invalid chat id' });
    const known = await findSession(chat);
    if (!known) return json(404, { ok: false, gone: true });
    engine.attach?.(sessionId, known.id, known.cwd ?? undefined);
    return json(200, { ok: true });
  }

  /** Answers a chat request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!/^\/api\/(chat|chat\/reports|chat\/attach|upload|new-session|stop)$/.test(url.pathname)) return false;
    return (await routes(req, res, url)) !== NOT_CHAT;
  }

  return { handle, engineTurnRunning };
}
