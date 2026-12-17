// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's side lists: what the page asks the CLI about, and their caches
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). Setup checks (list-setup.mjs,
// spawned: the server cannot import TypeScript); providers, models, slash
// commands and past chats are OpenCode's (routes/opencode.mjs, engineModels
// below). Plan usage is golaam-next's own (routes/usage.mjs), handed to the
// list routes as `readUsage`. Covered by lists.test.mjs and
// list-routes.test.mjs. The old program's spawned helpers and its second,
// CLI-shaped provider and model lists went with golaam-next's cleanup
// (2026-10-02).
//
// createLists takes the folder list-setup.mjs sits in and the project root it
// runs from, and hands back the setup checks and the caches a changed key
// forgets. createListRoutes, below, is the routes that read these lists.
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { spawn } from 'node:child_process';
import { golaamModel } from '../../keys/rows.mjs';

/**
 * @param {{ dirname: string, projectRoot: string }} where
 */
export function createLists({ dirname: __dirname, projectRoot: PROJECT_ROOT }) {

  // Setup checks (src/utils/setupState.ts), spawned: this server cannot import TypeScript.
  // Cached: the probes shell out to `where ffmpeg` and friends, and a section
  // header should not re-run them on every open.
  const SETUP_CACHE_TTL_MS = 30_000;
  // Keyed by the page's provider and model, because the report DESCRIBES them.
  // One shared slot answered the second caller with the first one's selection.
  const setupCache = new Map(); // `${provider}:${model}` -> { at, payload }

  /** A key changed: everything this server cached from the old keys is stale. */
  function forgetKeyCaches() {
    setupCache.clear();
  }

  function readSetupChecks(provider, model) {
    const cacheKey = `${provider ?? ''}:${model ?? ''}`;
    const hit = setupCache.get(cacheKey);
    if (hit && Date.now() - hit.at < SETUP_CACHE_TTL_MS) {
      return Promise.resolve(hit.payload);
    }
    return new Promise(resolve => {
      const script = path.join(__dirname, 'list-setup.mjs');
      // NOT `shell: true`, and the .exe named explicitly on Windows: a checkout
      // can live under a path with a space, which a shell would split.
      const bunCmd = process.platform === 'win32' ? 'bun.exe' : 'bun';
      // Settings -> About reports which provider and model will answer, and on
      // this page that is the dropdowns' choice (the old Golaam measured the
      // two disagreeing on one screen when it was not passed).
      const env = { ...process.env };
      const args = [...(provider ? ['--provider', provider] : []), ...(model ? ['--model', model] : [])];
      const child = spawn(bunCmd, ['run', script, ...args], {
        cwd: PROJECT_ROOT,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      child.stdout.on('data', d => (out += d));
      child.on('error', () => resolve({ ready: false, checks: [] }));
      // 45s, not 20. detectSetupState() measures ~14s standalone on this
      // machine — it probes ollama, shells out to `where` several times, and
      // gives the update check a 3s network budget — and it is slower again
      // when the server is also serving. A 20s cap killed it mid-probe and
      // returned an empty list, which the section then cached and showed as no
      // rows at all.
      const timer = setTimeout(() => child.kill(), 45_000);
      child.on('close', () => {
        clearTimeout(timer);
        let payload = null;
        try {
          payload = JSON.parse(out);
        } catch {
          /* killed, crashed, or partial output */
        }
        // Only cache a REAL answer. Caching the empty fallback would pin the
        // section to "no rows" for the whole TTL after one slow first call.
        if (payload?.checks?.length) setupCache.set(cacheKey, { at: Date.now(), payload });
        resolve(payload ?? { ready: false, checks: [] });
      });
    });
  }

  return { forgetKeyCaches, readSetupChecks };
}
/** What routes() returns for a path that is not one of the side lists'. */
const NOT_LISTS = Symbol('not a side-list route');

/**
 * A provider's models, from OpenCode's own list (engine.providers): what the
 * old catalogue spawner answered, in its shape ({models, fallbackModels,
 * active, note}), for the routes that still ask (a chat with no model named,
 * the fallback card).
 */
export function engineModels(engine) {
  return async provider => {
    const list = await engine.providers().catch(() => []);
    const found = list.find(p => p.id === provider);
    if (!found) return { models: [], fallbackModels: [], active: null, note: 'not connected' };
    return { models: found.models, fallbackModels: found.models, active: found.default ?? null, note: null };
  };
}

/**
 * The routes that read the side lists: /api/models and /api/providers
 * (OpenCode's), /api/usage, /api/setup, /api/commands and past chats
 * (/api/sessions). Covered by list-routes.test.mjs.
 */
export function createListRoutes({
  isValidProviderSelection,
  readUsage,
  readSetupChecks,
  listCommands,
  readSessions,
  deleteSession,
  readTranscript,
  // OpenCode (routes/opencode.mjs). Its providers and models answer the
  // pickers: only the ones it can answer with now.
  engine,
  // Providers whose key the last check said was refused: listed, but they cannot answer (connections.mjs says the same).
  refusedKeys = () => new Set(),
  // Ollama's models: how each runs on this computer, in words for the model menu (routes/local-models.mjs fitsFor).
  localFits = null,
}) {
  /** The engine's default model, without its provider's name, when it is one of this provider's models. */
  async function engineOwn(provider) {
    const model = await Promise.resolve(engine.defaultModel?.()).catch(() => null);
    const prefix = `${provider.id}/`;
    if (typeof model !== 'string' || !model.startsWith(prefix)) return null;
    const id = model.slice(prefix.length);
    return provider.models.includes(id) ? id : null;
  }

  async function engineLists(res, url) {
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let list;
    try {
      list = await engine.providers();
    } catch (err) {
      return json(500, { error: `Golaam's engine: ${err.message}` });
    }
    if (url.pathname === '/api/providers') {
      const pinned = process.env.GOLAAM_WEB_PROVIDER;
      const refused = refusedKeys();
      return json(200, {
        providers: list.map(p => (refused.has(p.id) ? { value: p.id, label: `${p.name} — key refused`, configured: false } : { value: p.id, label: p.name, configured: true })),
        active: list.some(p => p.id === pinned) ? pinned : (list.find(p => !refused.has(p.id)) ?? list[0])?.id ?? null,
      });
    }
    const provider = list.find(p => p.id === url.searchParams.get('provider'));
    if (!provider) return json(200, { provider: url.searchParams.get('provider'), models: [], modelSelectable: true, note: 'not connected' });
    // Golaam's own default for a vendor (golaam/keys/rows.mjs, the model the
    // Keys row names, measured by the old Golaam), before OpenCode's: seen
    // 2026-10-01, OpenCode's NVIDIA default (z-ai/glm-5.3-flash) sat
    // "thinking" for 2 minutes while the row promised Nemotron.
    const golaamDefault = golaamModel(provider.id, provider.models);
    // Else the engine's own default (engine-config.mjs golaamDefaultModel: with only Ollama, the model that runs
    // best on this computer) when it is this provider's, so the page starts where the Next terminal does.
    // OpenCode's own pick for Ollama is Golaam's hidden titles helper, never offered (seen 2026-12-16).
    const engineDefault = golaamDefault ? null : await engineOwn(provider);
    return json(200, {
      provider: provider.id,
      models: provider.models,
      fallbackModels: provider.models,
      default: process.env.GOLAAM_WEB_MODEL && provider.models.includes(process.env.GOLAAM_WEB_MODEL)
        ? process.env.GOLAAM_WEB_MODEL
        : golaamDefault ?? engineDefault ?? provider.default,
      modelSelectable: true,
      note: null,
      ...(provider.id === 'ollama' && localFits ? { fits: (await localFits(provider.models).catch(() => null))?.fits ?? null } : {}),
    });
  }

  async function routes(req, res, url) {
    if (req.method === 'GET' && (url.pathname === '/api/providers' || url.pathname === '/api/models')) {
      return engineLists(res, url);
    }
    if (req.method === 'GET' && url.pathname === '/api/sessions') {
      // Bounded, because the parameters arrive from a query string: a limit of
      // 5000 would spawn a scan of every transcript on disk per open.
      const asInt = (name, fallback, max) => {
        const n = Number.parseInt(url.searchParams.get(name) ?? '', 10);
        return Number.isFinite(n) && n >= 0 ? Math.min(n, max) : fallback;
      };
      const payload = await readSessions(asInt('limit', 40, 200), asInt('offset', 0, 100_000));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/sessions/transcript') {
      const id = url.searchParams.get('id') ?? '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !readTranscript) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not a chat id' }));
        return;
      }
      const payload = await readTranscript(id);
      res.writeHead(payload.ok ? 200 : 404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/sessions') {
      // DELETE, not a POST to /api/sessions/delete: this removes the thing the
      // path names, which is what the method is for — and it keeps the route
      // list one entry rather than two.
      //
      // The id arrives in the query string and is checked twice more before
      // anything is unlinked: for shape here, and against the projects
      // directory in deleteSessionFiles().
      const id = url.searchParams.get('id') ?? '';
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ deleted: false, note: 'not a chat id' }));
        return;
      }
      const payload = await deleteSession(id);
      res.writeHead(payload.deleted ? 200 : 500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/usage') {
      const provider = url.searchParams.get('provider') || 'local';
      const payload = await readUsage(provider, {
        // The client asks for a fresh read right after a turn, when the numbers
        // have actually moved; everything else is served from cache.
        force: url.searchParams.get('fresh') === '1',
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // No per-chat spend: OpenCode prices even free models from its catalogue
      // (routes/chat.mjs), so the page's own zero stands.
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/setup') {
      // The same checks /setup-golaam runs, spawned rather than reimplemented:
      // this server is plain Node and cannot import TypeScript.
      //
      // The page's own pickers decide what answers a turn here, so they decide
      // what the report describes. An unrecognised provider is dropped rather
      // than passed on: it reaches a child process's environment.
      const requested = url.searchParams.get('provider');
      const payload = await readSetupChecks(
        isValidProviderSelection(requested) ? requested : undefined,
        url.searchParams.get('model') || undefined,
      );
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/commands') {
      const payload = await listCommands();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    return NOT_LISTS;
  }

  /** Answers a side-list request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!/^\/api\/(models|providers|usage|setup|commands|sessions|sessions\/transcript)$/.test(url.pathname)) return false;
    return (await routes(req, res, url)) !== NOT_LISTS;
  }

  return { handle };
}
