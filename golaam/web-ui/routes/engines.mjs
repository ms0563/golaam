// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's engine routes: which engine makes pictures, videos and speech
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). The engine lists are the CLI's own
// (list-models.mjs --picture-engines / --video-engines), so this server holds
// no copy of them; only the choice is written here, into the engines.json the
// CLI reads. What it shares with the server arrives as arguments: the body
// reader, the model-list loader and its cache (the Provider menu uses them
// too), and where engines.json lives.
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** Golaam-wide engine choices. Must stay in step with enginesPath() in
 *  src/services/engines/pictureEngines.ts, which is what reads it. */
export function defaultEnginesPath() {
  const configHome = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
  return path.join(configHome, 'engines.json');
}

/**
 * The engine lists, from golaam-next's own engines (golaam/engines, which Node
 * loads directly), in place of the old CLI's list-models.mjs. `describe` maps
 * each lane's list name to the engines' own describe function. A list is kept
 * ten minutes (the live ones ask each vendor for its models); a failure is not
 * kept, so the next look asks again.
 */
export function createEngineLists(describe, { ttlMs = 10 * 60_000, now = () => Date.now() } = {}) {
  const kept = new Map(); // list name -> { at, promise }
  function listEngines(what) {
    const hit = kept.get(what);
    if (hit && now() - hit.at < ttlMs) return hit.promise;
    const fn = describe[what];
    if (!fn) return Promise.resolve({ engines: [], note: `unknown list ${what}` });
    const promise = Promise.resolve().then(fn);
    kept.set(what, { at: now(), promise });
    promise.catch(() => { if (kept.get(what)?.promise === promise) kept.delete(what); });
    return promise;
  }
  return { listEngines, forget: what => kept.delete(what) };
}

/** Each lane, and the list name that lists its engines. */
const LANES = {
  picture: '--picture-engines',
  // Each video engine's models come live from its own catalogue.
  video: '--video-engines',
  // A voice engine lists its models the same way, and their voices with them.
  voice: '--voice-engines',
};

/**
 * @param {{
 *   readBody: (req: import('node:http').IncomingMessage) => Promise<string>,
 *   listProviderModels: (what: string) => Promise<any>,
 *   forgetList: (what: string) => void,
 *   enginesPath?: () => string,
 * }} deps
 */
export function createEngineRoutes({ readBody, listProviderModels, forgetList, enginesPath = defaultEnginesPath, readAloud }) {
  /* Each lane is one key of engines.json, so a write merges rather than
     replaces. Chained and written through a temp file for the reasons given
     at writeStudioPrefs in server.js: concurrent writes truncated a file. */
  let enginesWrite = Promise.resolve();
  function writeEngineChoice(lane, value) {
    const run = enginesWrite.catch(() => {}).then(async () => {
      const target = enginesPath();
      let current = {};
      try {
        const parsed = JSON.parse(await fsp.readFile(target, 'utf8'));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) current = parsed;
      } catch {
        /* no file yet */
      }
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify({ ...current, [lane]: value }, null, 2), 'utf8');
      await fsp.rename(tmp, target);
    });
    enginesWrite = run;
    return run;
  }

  function send(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  /**
   * The speaker under an answer: POST {text, paid} → the picked voice's audio,
   * or JSON saying the computer's own voice reads it ({use:'computer', why?}) or
   * that a paid engine asks first ({use:'ask', engine}). `paid`: the engines
   * the page was told yes to in this visit. Nothing is saved. Leaving the page
   * or pressing Stop closes the request, which stops the engine's.
   */
  async function speak(req, res) {
    let incoming;
    try {
      incoming = JSON.parse((await readBody(req)) || '{}');
    } catch {
      send(res, 400, { ok: false, error: 'malformed JSON' });
      return true;
    }
    if (typeof incoming.text !== 'string' || !incoming.text.trim()) {
      send(res, 400, { ok: false, error: 'text is required' });
      return true;
    }
    const paid = Array.isArray(incoming.paid) ? incoming.paid.filter(id => typeof id === 'string') : [];
    const stop = new AbortController();
    res.on?.('close', () => { if (!res.writableFinished) stop.abort(); });
    let said;
    try {
      said = await readAloud(incoming.text, { paid, signal: stop.signal });
    } catch (err) {
      if (!stop.signal.aborted) send(res, 400, { ok: false, error: String(err?.message ?? err) });
      return true;
    }
    if (said.use !== 'engine') {
      send(res, 200, said);
      return true;
    }
    res.writeHead(200, {
      'Content-Type': said.extension === '.wav' ? 'audio/wav' : 'audio/mpeg',
      'Cache-Control': 'no-store',
      // Which voice spoke, for the button's label: a header holds only plain characters.
      'X-Golaam-Voice': encodeURIComponent(`${said.engine.label}, ${said.voice.label}`),
    });
    res.end(Buffer.from(said.audio));
    return true;
  }

  /** Answers a /api/engines/<lane> request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (url.pathname === '/api/engines/voice/speak' && req.method === 'POST' && readAloud) return speak(req, res);
    const lane = /^\/api\/engines\/(picture|video|voice)$/.exec(url.pathname)?.[1];
    if (!lane) return false;
    const list = LANES[lane];

    if (req.method === 'GET') {
      // fresh=1 after a key was added, so the picker need not wait out the cache.
      if (url.searchParams.get('fresh') === '1') forgetList(list);
      send(res, 200, await listProviderModels(list));
      return true;
    }

    if (req.method === 'POST') {
      let incoming;
      try {
        incoming = JSON.parse((await readBody(req)) || '{}');
      } catch {
        send(res, 400, { ok: false, error: 'malformed JSON' });
        return true;
      }
      // Validated against the engine list itself: a value from a POST body is
      // only accepted if the CLI knows it, and a model only if its engine offers it.
      const report = await listProviderModels(list);
      const engine = (report.engines ?? []).find(e => e.id === incoming.engine);
      const model = engine?.models?.find(m => m.id === incoming.model);
      const modelOk = !incoming.model || Boolean(model);
      // A voice belongs to a model, so only one that model lists is accepted.
      const voiceOk = !incoming.voice || Boolean(model && (model.voices ?? []).some(v => v.id === incoming.voice));
      if (!(incoming.engine === 'auto' || engine) || !modelOk || !voiceOk) {
        send(res, 400, { ok: false, error: 'unknown engine, model or voice' });
        return true;
      }
      try {
        await writeEngineChoice(
          lane,
          engine && incoming.model
            ? { engine: engine.id, model: incoming.model, ...(incoming.voice ? { voice: incoming.voice } : {}) }
            : { engine: incoming.engine },
        );
      } catch (err) {
        send(res, 500, { ok: false, error: String(err?.message ?? err) });
        return true;
      }
      forgetList(list);
      send(res, 200, { ok: true });
      return true;
    }

    return false;
  }

  return { handle, writeEngineChoice };
}
