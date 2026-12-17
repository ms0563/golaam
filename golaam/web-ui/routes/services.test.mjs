import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createKeyStore } from '../../keys/store.mjs';
import { configContent } from './opencode.mjs';
import { addressProblem, createServices } from './services.mjs';

// Hermetic: a throwaway home and a fake OpenCode (its MCP routes and events).
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-svc-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let n = 0;

function setup(statusMap = {}) {
  const home = path.join(ROOT, String(++n));
  const keyStore = createKeyStore({ home });
  const calls = [];
  const watchers = [];
  let restarts = 0;
  let finishAuth = null;
  const engine = {
    restart: async () => { restarts++; },
    onEvent: fn => { watchers.push(fn); },
    request: async (route, opts = {}) => {
      calls.push({ route, method: opts.method ?? 'GET', directory: opts.directory });
      if (route === '/mcp') return statusMap;
      if (route.endsWith('/auth/authenticate')) return new Promise(r => { finishAuth = r; });
      return true;
    },
  };
  const services = createServices({ home, keyStore, engine, directory: () => 'C:/work' });
  return { services, keyStore, calls, home, emit: e => watchers.forEach(w => w(e)), finish: v => finishAuth?.(v), restarts: () => restarts };
}

describe('the Plugins list, in the old shapes', () => {
  test('Notion, Gmail and Google Calendar are offered; nothing added yet', async () => {
    const { services } = setup();
    const { services: rows, otherServices } = await services.list();
    expect(rows.map(r => [r.id, r.added, r.detail])).toEqual([['notion', false, 'not connected'], ['gmail', false, 'not connected'], ['google-calendar', false, 'not connected']]);
    expect(rows[1].ownClient.redirectUri).toBe('http://localhost:39180/callback');
    // Board "Mail at the desk" (M1a): Your mail is the one door for mail; Google's plugin stays for Job search's /gmail-sync.
    expect(rows[1].purpose).toBe("Google's plugin, for Job search's /gmail-sync. For your mail in every chat, use Your mail.");
    // Board "Prepare" (P1a): Google's own Calendar MCP server, a row beside Gmail; its own sign-in address;
    // the events scope named, since Google's guide lists read-only ones and Prepare puts dates in.
    expect(rows[2]).toMatchObject({ label: 'Google Calendar', url: 'https://calendarmcp.googleapis.com/mcp/v1', usedBy: 'Prepare' });
    expect(rows[2].ownClient.redirectUri).toBe('http://localhost:39181/callback');
    expect(rows[2].ownClient.guide).toBe('https://developers.google.com/workspace/calendar/api/guides/configure-mcp-server');
    expect(rows[2].ownClient.steps.join(' ')).toContain('https://www.googleapis.com/auth/calendar.events');
    expect(otherServices).toEqual([]);
  });

  test("each row says what OpenCode says about it, failures by their error", async () => {
    const s = setup({ notion: { status: 'needs_auth' }, mine: { status: 'failed', error: 'timed out' } });
    await s.services.add('notion');
    await s.services.addCustom('mine', 'https://mcp.example.com/mcp');
    const { services: rows, otherServices } = await s.services.list();
    expect(rows[0]).toMatchObject({ id: 'notion', added: true, signedIn: false, detail: 'added: sign in to finish' });
    expect(otherServices[0]).toMatchObject({ name: 'mine', kind: 'web', where: 'mcp.example.com', removable: true, connected: false, note: 'it did not connect: timed out' });
  });
});

describe('adding', () => {
  test('a service goes into golaam-next\'s list and OpenCode restarts with it', async () => {
    const s = setup();
    expect(await s.services.add('notion')).toEqual({ ok: true });
    expect(s.restarts()).toBe(1);
    expect(await s.services.mcpConfig()).toEqual({ mcp: { notion: { type: 'remote', url: 'https://mcp.notion.com/mcp' } } });
    expect(JSON.parse(configContent(undefined, await s.services.mcpConfig())).mcp.notion.url).toBe('https://mcp.notion.com/mcp');
  });

  test("Gmail needs the user's own client; its ID is checked; the secret goes to the key file", async () => {
    const s = setup();
    expect((await s.services.add('gmail')).error).toContain('needs your own OAuth client');
    expect((await s.services.add('gmail', { clientId: 'has space', clientSecret: 's' })).error).toContain('client ID does not look right');
    expect(await s.services.add('gmail', { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'shh' })).toEqual({ ok: true });
    expect((await s.keyStore.all()).GOLAAM_MCP_GMAIL_CLIENT_SECRET).toBe('shh');
    expect((await s.services.mcpConfig()).mcp.gmail.oauth).toEqual({ clientId: 'abc.apps.googleusercontent.com', redirectUri: 'http://localhost:39180/callback', clientSecret: 'shh' });
    // The list file itself never holds the secret.
    expect(fs.readFileSync(s.services.file, 'utf8')).not.toContain('shh');
  });

  test('by address: only web addresses, https (http just for this computer), not a listed service', async () => {
    expect(addressProblem('ftp://x')).toContain('https://');
    expect(addressProblem('http://example.com/mcp')).toContain('https://');
    expect(addressProblem('http://localhost:8080/mcp')).toBeNull();
    expect(addressProblem('https://mcp.notion.com/other')).toContain('Notion');
    expect(addressProblem('not a url')).toContain('not a web address');
    const s = setup({ mine: { status: 'needs_auth' } });
    expect((await s.services.addCustom('bad name!', 'https://x.com')).error).toContain('letters, digits');
    expect((await s.services.addCustom('notion', 'https://x.com')).error).toContain('one of the services above');
    expect(await s.services.addCustom('mine', 'https://mcp.example.com/mcp')).toEqual({ ok: true, needsSignIn: true });
  });
});

describe('signing in, and Remove', () => {
  test("OpenCode signs in in the background; the page's checks follow it; a page it could not open is offered", async () => {
    const s = setup();
    await s.services.add('notion');
    expect(await s.services.signIn('notion', 'check')).toEqual({ ok: true, status: 'idle' });
    expect(await s.services.signIn('notion', 'start')).toEqual({ ok: true });
    expect(s.calls.at(-1)).toMatchObject({ route: '/mcp/notion/auth/authenticate', method: 'POST', directory: 'C:/work' });
    expect((await s.services.signIn('notion', 'check')).status).toBe('waiting');
    s.emit({ type: 'mcp.browser.open.failed', properties: { mcpName: 'notion', url: 'https://auth.example/consent' } });
    expect((await s.services.signIn('notion', 'check')).authUrl).toBe('https://auth.example/consent');
    s.finish({ status: 'connected' });
    await new Promise(r => setTimeout(r, 20));
    expect(await s.services.signIn('notion', 'check')).toMatchObject({ status: 'done', message: 'Signed in to Notion. Chats started from now on can use it.' });
  });

  test('a service that needs no sign-in reads "no sign-in needed", not "signed in"; one signed in here reads "signed in"', async () => {
    const s = setup({ open: { status: 'connected' }, closed: { status: 'connected' } });
    await s.services.addCustom('open', 'https://open.example/mcp');
    await s.services.addCustom('closed', 'https://closed.example/mcp');
    await s.services.signIn('closed', 'start');
    s.finish({ status: 'connected' });
    await new Promise(r => setTimeout(r, 20));
    const { otherServices } = await s.services.list();
    expect(otherServices.map(o => [o.name, o.signedIn, o.needsSignIn])).toEqual([['open', false, false], ['closed', true, false]]);
  });

  test('Claude on the plan gets only connected services that need no sign-in, by address', async () => {
    const s = setup({ open: { status: 'connected' }, closed: { status: 'connected' }, down: { status: 'failed', error: 'x' }, notion: { status: 'connected' } });
    await s.services.addCustom('open', 'https://open.example/mcp');
    await s.services.addCustom('closed', 'https://closed.example/mcp');
    await s.services.addCustom('down', 'https://down.example/mcp');
    await s.services.add('notion');
    await s.services.signIn('closed', 'start');
    s.finish({ status: 'connected' });
    await new Promise(r => setTimeout(r, 20));
    expect(await s.services.forClaude()).toEqual([{ name: 'open', url: 'https://open.example/mcp' }]);
  });

  test('a service not added cannot sign in', async () => {
    expect((await setup().services.signIn('notion', 'start')).error).toContain('not connected yet');
  });

  test('Remove signs out at OpenCode, forgets the service and its secret, and restarts', async () => {
    const s = setup();
    await s.services.add('gmail', { clientId: 'abc.apps.googleusercontent.com', clientSecret: 'shh' });
    expect(await s.services.remove('gmail')).toEqual({ ok: true });
    expect(s.calls.some(c => c.route === '/mcp/gmail/auth' && c.method === 'DELETE')).toBe(true);
    expect(await s.services.mcpConfig()).toEqual({});
    expect((await s.keyStore.all()).GOLAAM_MCP_GMAIL_CLIENT_SECRET).toBeUndefined();
    expect(s.restarts()).toBe(2);
  });
});

test("a plugin never takes a bot's name (@name would mean both)", async () => {
  const home = path.join(ROOT, 'with-bots');
  const keyStore = createKeyStore({ home });
  const engine = { request: async () => ({}), restart: async () => {}, onEvent: () => () => {} };
  const services = createServices({ home, keyStore, engine, directory: () => 'C:/work', botNames: async () => ['golaam', 'higgsfield'] });
  expect((await services.addCustom('higgsfield', 'https://mcp.example.com/mcp')).error).toBe('There is a bot called higgsfield, so @higgsfield would mean both. Give the plugin another name.');
});
