// ─────────────────────────────────────────────────────────────────────────────
// Settings > Plugins: the services Golaam's chats can use (MCP servers), on
// OpenCode's own MCP support
// ─────────────────────────────────────────────────────────────────────────────
// The page and its wording are the old Golaam's (sections/connections.mjs):
// the services Golaam offers (Notion, Gmail), the ones added by address,
// sign-in from the page. The work behind it is OpenCode's: it connects,
// signs in (OAuth, a service's own client included), keeps the sign-in in
// its data folder (inside golaam-next's home) and reports each server's
// status. OpenCode's own "add" is runtime-only and per project, so golaam-next
// keeps its list in <home>/services.json and hands it to OpenCode as config
// `mcp` when it starts (restarted on change, as for keys and Claude).
// A client secret goes to golaam-next's key file, like any key.
//
// Kept from the old Golaam (its services/connections.ts): services matched by
// address, not name; only web addresses may be added from the page (a page
// must not be able to start a program on this computer); https only, http
// just for this computer; Gmail's client ID checked; Remove signs out, then
// forgets. Gmail keeps the old redirect address
// (http://localhost:39180/callback; OpenCode honours its port and path), so a
// Google client set up for the old Golaam works unchanged.
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import path from 'node:path';

export const GMAIL_CALLBACK_PORT = 39180;
const GMAIL_REDIRECT = `http://localhost:${GMAIL_CALLBACK_PORT}/callback`;
export const CALENDAR_CALLBACK_PORT = 39181;
const CALENDAR_REDIRECT = `http://localhost:${CALENDAR_CALLBACK_PORT}/callback`;

/** The services Golaam offers, as the old Golaam listed them. */
export const SERVICES = [
  {
    id: 'notion',
    label: 'Notion',
    url: 'https://mcp.notion.com/mcp',
    purpose: 'Your Notion workspace, for /notion-sync and any chat',
    usedBy: '/notion-sync',
  },
  {
    id: 'gmail',
    label: 'Gmail',
    url: 'https://gmailmcp.googleapis.com/mcp/v1',
    // Board "Mail at the desk" (M1a): Settings › Your mail is the one door for mail, every mailbox and model;
    // Google's plugin stays for Job search's /gmail-sync, which is frozen and built on it.
    purpose: "Google's plugin, for Job search's /gmail-sync. For your mail in every chat, use Your mail.",
    usedBy: '/gmail-sync',
    ownClient: {
      callbackPort: GMAIL_CALLBACK_PORT,
      redirectUri: GMAIL_REDIRECT,
      guide: 'https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server',
      // Google's Gmail MCP server is a Developer Preview: no step here is optional.
      steps: [
        'Join the Google Workspace Developer Preview Program.',
        'In a Google Cloud project, enable the Gmail API and the Gmail MCP API.',
        `Create an OAuth client of type "Web application" with the redirect URI ${GMAIL_REDIRECT}`,
        'Paste its client ID and client secret below.',
      ],
    },
  },
  // Board "Prepare" (P1a): Google's own Calendar MCP server, beside Gmail, through OpenCode's MCP engine, so
  // Prepare's dates (and any chat) can go into your calendar; Activity stays Golaam's own calendar.
  {
    id: 'google-calendar',
    label: 'Google Calendar',
    url: 'https://calendarmcp.googleapis.com/mcp/v1',
    purpose: "Your calendar's events, for Prepare's dates and any chat",
    usedBy: 'Prepare',
    ownClient: {
      callbackPort: CALENDAR_CALLBACK_PORT,
      redirectUri: CALENDAR_REDIRECT,
      guide: 'https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server',
      // Google's Calendar MCP server is a Developer Preview too; its guide lists read-only scopes, and putting
      // dates in needs the events one.
      steps: [
        'Join the Google Workspace Developer Preview Program.',
        "In a Google Cloud project (Gmail's works), enable the Google Calendar API and the Google Calendar MCP API.",
        'On the OAuth consent screen, add the scope https://www.googleapis.com/auth/calendar.events, so your dates can be put in.',
        `Create an OAuth client of type "Web application" (or reuse Gmail's) with the redirect URI ${CALENDAR_REDIRECT}`,
        'Paste its client ID and client secret below.',
      ],
    },
  },
];

const NAME = /^[A-Za-z0-9_-]{1,64}$/;
const secretKey = id => `GOLAAM_MCP_${id.toUpperCase().replace(/-/g, '_')}_CLIENT_SECRET`;

function sameHost(a, b) {
  try { return new URL(a).host === new URL(b).host; } catch { return false; }
}

/** Why an address may not be added from the page, or null (the old rules). */
export function addressProblem(address) {
  let url;
  try { url = new URL(String(address ?? '').trim()); } catch { return `That is not a web address: ${address}`; }
  const here = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(here && url.protocol === 'http:')) return 'Use an https:// address (http:// only for a server on this computer).';
  const known = SERVICES.find(s => sameHost(url.href, s.url));
  if (known) return `That is ${known.label}: connect it from its own row.`;
  return null;
}

/**
 * @param {{ home: string, keyStore: ReturnType<typeof import('../../keys/store.mjs').createKeyStore>,
 *           engine: { request: Function, restart: () => Promise<unknown>, onEvent?: Function },
 *           directory: () => string }} deps  directory: a folder to ask OpenCode about (its MCP state is per project).
 */
export function createServices({ home, keyStore, engine, directory, botNames = async () => [] }) {
  const file = path.join(home, 'services.json');
  const signIns = new Map(); // name -> { status: 'waiting'|'done'|'failed', message?, authUrl? }

  // OpenCode says when it could not open the browser, with the sign-in page.
  engine.onEvent?.(event => {
    if (event?.type !== 'mcp.browser.open.failed') return;
    const p = event.properties ?? {};
    const state = signIns.get(p.mcpName);
    if (state && typeof p.url === 'string') state.authUrl = p.url;
  });

  async function readList() {
    try {
      const data = JSON.parse(await fsp.readFile(file, 'utf8'));
      return data && typeof data.servers === 'object' && data.servers ? data.servers : {};
    } catch {
      return {};
    }
  }
  async function writeList(servers) {
    await fsp.mkdir(home, { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ servers }, null, 2), 'utf8');
  }

  /** OpenCode's config for the list: `mcp`, read each time OpenCode starts. */
  async function mcpConfig() {
    const servers = await readList();
    const secrets = await keyStore.all();
    const mcp = {};
    for (const [name, s] of Object.entries(servers)) {
      mcp[name] = {
        type: 'remote',
        url: s.url,
        ...(s.oauth ? { oauth: { clientId: s.oauth.clientId, redirectUri: s.oauth.redirectUri, ...(secrets[secretKey(name)] ? { clientSecret: secrets[secretKey(name)] } : {}) } } : {}),
      };
    }
    return Object.keys(mcp).length ? { mcp } : {};
  }

  async function statuses() {
    try { return (await engine.request('/mcp', { directory: directory() })) ?? {}; } catch { return {}; }
  }

  function describe(status) {
    if (!status) return { connected: false, signedIn: false, needsSignIn: false, note: 'starting' };
    switch (status.status) {
      case 'connected': return { connected: true, signedIn: true, needsSignIn: false, note: 'signed in' };
      case 'needs_auth': return { connected: false, signedIn: false, needsSignIn: true, note: 'sign in to finish' };
      case 'needs_client_registration': return { connected: false, signedIn: false, needsSignIn: false, note: 'it needs a client of your own' };
      case 'failed': return { connected: false, signedIn: false, needsSignIn: false, note: `it did not connect: ${status.error}` };
      default: return { connected: false, signedIn: false, needsSignIn: false, note: String(status.status ?? 'off') };
    }
  }

  /** What the page lists: {services, otherServices}, in the old shapes. */
  async function list() {
    const servers = await readList();
    const status = await statuses();
    const services = SERVICES.map(service => {
      const name = Object.keys(servers).find(n => sameHost(servers[n].url, service.url));
      const d = describe(name ? status[name] : undefined);
      const named = name && name !== service.id ? ` as "${name}"` : '';
      return {
        ...service,
        added: Boolean(name),
        signedIn: d.signedIn,
        connected: d.connected,
        detail: !name ? 'not connected' : d.connected ? `signed in${named}` : `added${named}: ${d.note}`,
      };
    });
    const otherServices = Object.entries(servers)
      .filter(([, s]) => !SERVICES.some(service => sameHost(s.url, service.url)))
      .map(([name, s]) => {
        const d = describe(status[name]);
        let where = s.url;
        try { where = new URL(s.url).host; } catch { /* as written */ }
        // "Signed in" only after a sign-in here finished (OpenCode's status
        // says "connected" for a server that needs none, too): the page then
        // says "no sign-in needed", as the old Golaam did.
        const signedIn = Boolean(s.signedIn) && d.connected;
        return { name, kind: 'web', where, scope: 'user', signedIn, needsSignIn: d.needsSignIn, removable: true, connected: d.connected, note: d.note };
      });
    return { services, otherServices };
  }

  /** Add one of Golaam's services (Gmail with the user's own client). */
  async function add(id, client) {
    const service = SERVICES.find(s => s.id === id);
    if (!service) return { ok: false, error: `${id} is not a service Golaam connects.` };
    const servers = await readList();
    const found = Object.keys(servers).find(n => sameHost(servers[n].url, service.url));
    const hasClient = client && (client.clientId || client.clientSecret);
    if (hasClient) {
      if (!service.ownClient) return { ok: false, error: `${service.label} needs no OAuth client of your own.` };
      if (!client.clientId || /\s/.test(client.clientId) || client.clientId.length > 512) {
        return { ok: false, error: 'That client ID does not look right: it is one word, usually ending in .apps.googleusercontent.com.' };
      }
      if (!String(client.clientSecret ?? '').trim() || /[\r\n]/.test(client.clientSecret)) return { ok: false, error: 'Client secret: it is one line, and not empty.' };
    }
    if (found && !hasClient) return { ok: true }; // already there: signing in is next
    if (!found && service.ownClient && !hasClient) return { ok: false, error: `${service.label} needs your own OAuth client: its ID and secret.` };
    servers[found ?? service.id] = {
      url: service.url,
      ...(hasClient ? { oauth: { clientId: client.clientId.trim(), redirectUri: service.ownClient.redirectUri } } : {}),
    };
    if (hasClient) await keyStore.set(secretKey(found ?? service.id), client.clientSecret.trim());
    await writeList(servers);
    await engine.restart().catch(() => {});
    return { ok: true };
  }

  /** Add any service by its web address, under a name the user chose. */
  async function addCustom(name, address) {
    if (!NAME.test(name)) return { ok: false, error: 'A name is letters, digits, hyphens and underscores, like my-notes.' };
    if (SERVICES.some(s => s.id === name)) return { ok: false, error: `${name} is one of the services above: connect it from its own row.` };
    // A bot answers to @name too (golaam/bots): one name, one thing.
    if ((await botNames().catch(() => [])).includes(String(name).toLowerCase())) return { ok: false, error: `There is a bot called ${name}, so @${name} would mean both. Give the plugin another name.` };
    const problem = addressProblem(address);
    if (problem) return { ok: false, error: problem };
    const servers = await readList();
    servers[name] = { url: String(address).trim() };
    await writeList(servers);
    await engine.restart().catch(() => {});
    // Whether it asks for a sign-in, as OpenCode found when it connected.
    const d = describe((await statuses())[name]);
    return { ok: true, needsSignIn: d.needsSignIn };
  }

  /** Sign out (OpenCode forgets the tokens) and forget the service. */
  async function remove(id) {
    const servers = await readList();
    const service = SERVICES.find(s => s.id === id);
    const name = service ? Object.keys(servers).find(n => sameHost(servers[n].url, service.url)) : servers[id] ? id : undefined;
    if (!name) return { ok: true };
    await engine.request(`/mcp/${encodeURIComponent(name)}/auth`, { method: 'DELETE', directory: directory() }).catch(() => {});
    delete servers[name];
    await writeList(servers);
    await keyStore.remove(secretKey(name)).catch(() => {});
    signIns.delete(name);
    await engine.restart().catch(() => {});
    return { ok: true };
  }

  async function nameFor(id) {
    const servers = await readList();
    const service = SERVICES.find(s => s.id === id);
    if (service) return Object.keys(servers).find(n => sameHost(servers[n].url, service.url));
    return servers[id] ? id : undefined;
  }

  /**
   * The page's sign-in: 'start' begins OpenCode's sign-in in the background
   * (it opens the browser and waits for the service); 'check' says where it is.
   */
  async function signIn(id, step) {
    const name = await nameFor(id);
    const label = SERVICES.find(s => s.id === id)?.label ?? id;
    if (!name) return { ok: false, error: `${label} is not connected yet.` };
    if (step === 'start') {
      const state = { status: 'waiting' };
      signIns.set(name, state);
      engine.request(`/mcp/${encodeURIComponent(name)}/auth/authenticate`, { method: 'POST', directory: directory() })
        .then(async result => {
          if (result?.status === 'connected') {
            // Remembered, so the row can say "signed in" (see list()).
            const servers = await readList();
            if (servers[name]) { servers[name].signedIn = true; await writeList(servers); }
            Object.assign(state, { status: 'done', message: `Signed in to ${label}. Chats started from now on can use it.` });
          } else {
            Object.assign(state, { status: 'failed', message: result?.error ? `The sign-in did not finish: ${result.error}` : 'The sign-in did not finish.' });
          }
        })
        .catch(err => Object.assign(state, { status: 'failed', message: `The sign-in did not finish: ${err.message}` }));
      return { ok: true };
    }
    if (step === 'check') {
      const state = signIns.get(name);
      if (!state) return { ok: true, status: 'idle' };
      return { ok: true, status: state.status, ...(state.message ? { message: state.message } : {}), ...(state.authUrl ? { authUrl: state.authUrl } : {}) };
    }
    return { ok: false, error: 'unknown step' };
  }

  /**
   * The services Claude on the plan can use too: those that need no sign-in
   * and that OpenCode reached. Claude runs its own program, which cannot see
   * OpenCode's connections, so it is given their addresses. Signed-in ones
   * (Notion, Gmail) are left out on purpose: their sign-in lives in OpenCode,
   * and copying tokens across is not done until it is designed properly.
   */
  async function forClaude() {
    const servers = await readList();
    const status = await statuses();
    return Object.entries(servers)
      .filter(([name, s]) => !s.oauth && !s.signedIn && status[name]?.status === 'connected')
      .filter(([, s]) => !SERVICES.some(service => sameHost(s.url, service.url)))
      .map(([name, s]) => ({ name, url: s.url }));
  }

  return { list, add, addCustom, remove, signIn, mcpConfig, forClaude, file };
}
