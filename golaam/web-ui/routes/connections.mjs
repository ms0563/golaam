// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Connections routes: accounts, keys, services, custom providers
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4: one file per section, each with
// its own tests). What it shares with the rest of the server arrives as
// arguments: the body reader, the cache reset, and golaam-next's keys,
// services and accounts. (The old program's connections script, which these
// routes used to relay to, is gone: it died on its first import.)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {{
 *   readBody: (req: import('node:http').IncomingMessage) => Promise<string>,
 *   forgetKeyCaches: () => void,
 *   keys: object, services: object, accounts: object,
 * }} deps
 */
export function createConnectionsRoutes({
  readBody,
  forgetKeyCaches,
  // golaam-next's own keys (golaam/keys): the list, saving or removing one,
  // and the providers the user adds.
  keys = null,
  // golaam-next's services (routes/services.mjs, on OpenCode's MCP): the
  // Plugins list, adding and removing one, and signing in to one.
  services = null,
  // golaam-next's accounts (routes/accounts.mjs, on OpenCode's sign-ins):
  // their rows and the page's sign-in steps.
  accounts = null,
  // Check now (board E "Ready means it answers"; routes/connection-check.mjs): each account and key asked once.
  check = null,
  // Providers whose saved key the last check said was refused (server.js: Golaam's key rows only): they cannot answer.
  refusedKeys = () => new Set(),
  // Where Golaam is working (routes/reach.mjs, board "Where Golaam is working" v2): ({provider, model, force}) ->
  // { where: online|local, internet: online|offline|unknown, retryMs }.
  reach = null,
}) {
  /** A JSON body, or {} when it is missing or malformed — the lenient reading most routes here take. */
  async function lenientBody(req) {
    try {
      return JSON.parse((await readBody(req)) || '{}');
    } catch {
      return {};
    }
  }

  function send(res, status, payload) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(payload));
  }

  /** Answers a /api/connections request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/connections')) return false;

    // Check now (board E): every account and key answers one word, or one provider (a key just saved).
    if (check && req.method === 'POST' && url.pathname === '/api/connections/check') {
      const picked = url.searchParams.get('picked') ?? '';
      const only = url.searchParams.get('only') ?? '';
      if (![picked, only].every(v => /^[\w.:-]{0,80}$/.test(v))) { send(res, 400, { ok: false, error: 'No such provider.' }); return true; }
      await check.run({ picked, only });
      // Settings › About reads the same answers: its kept copy goes.
      forgetKeyCaches();
      send(res, 200, { ok: true, ...check.read() });
      return true;
    }
    // Where Golaam is working, for the Connections button and the terminal's bar: online or on this computer, and
    // whether the internet is there; force (Check now) knocks at once.
    if (reach && req.method === 'GET' && url.pathname === '/api/connections/reach') {
      const provider = url.searchParams.get('provider') ?? '';
      const model = url.searchParams.get('model') ?? '';
      if (![provider, model].every(v => /^[\w.:/@+-]{0,200}$/.test(v))) { send(res, 400, { ok: false, error: 'No such provider.' }); return true; }
      send(res, 200, { ok: true, ...(await reach({ provider, model, force: url.searchParams.get('force') === '1' })) });
      return true;
    }
    if (check && req.method === 'GET' && url.pathname === '/api/connections/checks') {
      send(res, 200, { ok: true, ...check.read() });
      return true;
    }

    // Connections: every account and key Golaam can use, from the CLI's own
    // list. Keys are written by the CLI's writer, the one /login uses; this
    // server relays them and never sends a value back to the page.
    if (req.method === 'GET' && url.pathname === '/api/connections' && keys) {
      // golaam-next: its keys, its accounts and its services.
      const listed = services ? await services.list().catch(() => ({ services: [], otherServices: [] })) : { services: [], otherServices: [] };
      const rows = accounts ? await accounts.list().catch(() => []) : [];
      const refused = refusedKeys();
      const keyList = (await keys.rows()).map(row => (row.group === 'Chat models' && row.provider && refused.has(row.provider) ? { ...row, refused: true } : row));
      send(res, 200, { ok: true, keys: keyList, accounts: rows, services: listed.services, otherServices: listed.otherServices });
      return true;
    }
    // Every provider Golaam's engine knows (golaam/keys/catalog.mjs): Settings > Add a provider.
    if (req.method === 'GET' && url.pathname === '/api/connections/catalog' && keys?.catalog) {
      const providers = await keys.catalog().catch(() => null);
      send(res, providers ? 200 : 503, providers ? { ok: true, providers } : { ok: false, error: 'Golaam could not read the provider list. Try again in a moment.' });
      return true;
    }
    // A provider connected in the engine (a sign-in, or the terminal's /connect): Remove signs it out.
    if (req.method === 'POST' && url.pathname === '/api/connections/catalog-signout' && keys?.signOutProvider) {
      const incoming = await lenientBody(req);
      const id = String(incoming.provider ?? '');
      const payload = /^[a-z0-9][a-z0-9._-]{0,63}$/.test(id) ? await keys.signOutProvider(id).catch(err => ({ ok: false, error: err.message })) : { ok: false, error: 'unknown provider' };
      if (payload.ok) {
        forgetKeyCaches();
        await keys.restartEngine().catch(() => {});
      }
      send(res, payload.ok ? 200 : 400, payload);
      return true;
    }
    if (req.method === 'POST' && services && url.pathname === '/api/connections/service') {
      const incoming = await lenientBody(req);
      const id = String(incoming.id ?? '');
      const action = String(incoming.action ?? '');
      let payload;
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !['add', 'add-custom', 'remove'].includes(action)) {
        payload = { ok: false, error: 'unknown service or action' };
      } else if (action === 'remove') {
        payload = await services.remove(id);
      } else if (action === 'add-custom') {
        payload = await services.addCustom(id, String(incoming.url ?? ''));
      } else {
        payload = await services.add(id, { clientId: String(incoming.clientId ?? '').trim(), clientSecret: String(incoming.clientSecret ?? '') });
      }
      send(res, payload.ok === false ? 400 : 200, payload);
      return true;
    }
    if (req.method === 'POST' && services && url.pathname === '/api/connections/signin') {
      const incoming = await lenientBody(req);
      const account = String(incoming.account ?? '');
      if (account.startsWith('service:')) {
        const payload = await services.signIn(account.slice('service:'.length), String(incoming.step ?? ''));
        send(res, payload.ok === false ? 400 : 200, payload);
        return true;
      }
      if (accounts) {
        const payload = await accounts.signIn(account, String(incoming.step ?? ''));
        send(res, payload.ok === false ? 400 : 200, payload);
        return true;
      }
    }
    if (req.method === 'POST' && accounts?.chatgptWebTools && url.pathname === '/api/connections/chatgpt-tools') {
      const incoming = await lenientBody(req);
      const payload = await accounts.chatgptWebTools(String(incoming.action ?? ''), incoming);
      send(res, payload?.ok === false ? 400 : 200, payload);
      return true;
    }
    // Providers the user adds (golaam/keys/providers.mjs): OpenCode starts again to offer them.
    if (req.method === 'POST' && keys?.providers && url.pathname === '/api/connections/provider') {
      const incoming = await lenientBody(req);
      const action = String(incoming.action ?? '');
      let payload;
      try {
        if (action === 'add') payload = await keys.providers.add(incoming);
        else if (action === 'delete' && /^[a-z0-9-]+$/.test(String(incoming.name ?? ''))) payload = await keys.providers.remove(String(incoming.name));
        else payload = { ok: false, error: 'unknown provider action' };
      } catch (err) {
        payload = { ok: false, error: err.message || 'not saved' };
      }
      if (payload.ok) {
        forgetKeyCaches();
        await keys.restartEngine().catch(() => {});
      }
      send(res, payload.ok === false ? 400 : 200, payload);
      return true;
    }
    if (req.method === 'POST' && accounts && url.pathname === '/api/connections/signout') {
      const incoming = await lenientBody(req);
      const payload = await accounts.signOut(String(incoming.account ?? ''));
      send(res, payload.ok === false ? 400 : 200, payload);
      return true;
    }
    if (req.method === 'POST' && keys
        && (url.pathname === '/api/connections/key' || url.pathname === '/api/connections/remove')) {
      let incoming;
      try {
        incoming = JSON.parse((await readBody(req)) || '{}');
      } catch {
        send(res, 400, { ok: false, error: 'malformed JSON' });
        return true;
      }
      const name = typeof incoming.name === 'string' ? incoming.name : '';
      // Only the keys golaam-next asks for: the writer can be reached from the page.
      if (!(await keys.writable()).has(name)) {
        send(res, 400, { ok: false, error: 'not a key name' });
        return true;
      }
      const removing = url.pathname.endsWith('/remove');
      // Removing a provider's key 1 removes its other keys too (routes/key-pool.mjs): none is left without key 1.
      const extras = removing ? (keys.extraKeys?.(name) ?? []) : [];
      try {
        for (const extra of extras) await keys.store.remove(extra);
        if (removing) await keys.store.remove(name);
        else await keys.store.set(name, String(incoming.value ?? ''));
      } catch (err) {
        send(res, 400, { ok: false, error: err.message || 'not saved' });
        return true;
      }
      // Every later spawn inherits this process's environment, so the change
      // has to land here too (as in the old Golaam).
      if (removing) delete process.env[name];
      else process.env[name] = String(incoming.value).trim();
      for (const extra of extras) { delete process.env[extra]; keys.forgetKey?.(extra); }
      // A changed key: whether the old one was refused no longer holds (the setup checks the new one).
      const changed = [name, ...extras];
      check?.forget?.([...new Set((await keys.rows()).filter(row => row.provider && row.keys?.some(k => changed.includes(k.name))).map(row => row.provider))]);
      forgetKeyCaches();
      // OpenCode reads a chat vendor's key when it starts.
      // A chat key, or a key a tool is offered by (a search key): OpenCode starts again with it.
      if ((await keys.isChatKey(name)) || keys.restartsEngine?.(name)) await keys.restartEngine().catch(() => {});
      send(res, 200, { ok: true });
      return true;
    }
    return false;
  }

  return { handle };
}
