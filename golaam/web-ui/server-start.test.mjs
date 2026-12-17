import { expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The web server comes up: a whole-file check that no line runs before what it
// needs (2026-10-01, the token read before it existed crashed every start).
// A throwaway home, a free port, no OpenCode (GOLAAM_WEB_NO_ENGINE), and
// nothing of the user's: no keys, no sign-ins. Started on Bun, as Golaam starts it
// (run-golaam-next.ps1 and .sh, the app; never Node, break-it C1).
test('the server starts and answers its own page', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-start-'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/_API_KEY$|_TOKEN$|^GOLAAM_|^OPENCODE_|^CLAUDE_|^ANTHROPIC_/.test(k)) env[k] = v;
  const port = String(38000 + Math.floor(Math.random() * 1000));
  Object.assign(env, { GOLAAM_NEXT_HOME: path.join(home, 'golaam'), PORT: port, GOLAAM_WEB_TOKEN: 'start-test', GOLAAM_WEB_NO_ENGINE: '1', USERPROFILE: home, HOME: home });
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => (out += d));
  child.stderr.on('data', d => (out += d));
  try {
    for (let i = 0; i < 100 && !/ready at/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    expect(out).toContain(`ready at http://127.0.0.1:${port}/`);
    // Its output here is a pipe, as a hidden start's is a log file: never the key (security L2).
    expect(out).not.toContain('start-test');
    const page = await fetch(`http://127.0.0.1:${port}/?token=start-test`);
    expect(page.status).toBe(200);
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

// The page's Stop button (POST /api/stop: stop this answer) once shut the whole of Golaam down:
// "golaam-next stop" had been given the same address, ahead of the chat's (the break-it pass,
// 2026-10-29). Stopping an answer keeps Golaam running; only /api/shutdown stops it.
test("Stop stops the answer, not Golaam; /api/shutdown stops Golaam", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-stop-'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/_API_KEY$|_TOKEN$|^GOLAAM_|^OPENCODE_|^CLAUDE_|^ANTHROPIC_/.test(k)) env[k] = v;
  const port = String(39000 + Math.floor(Math.random() * 500));
  Object.assign(env, { GOLAAM_NEXT_HOME: path.join(home, 'golaam'), PORT: port, GOLAAM_WEB_TOKEN: 'stop-test', GOLAAM_WEB_NO_ENGINE: '1', USERPROFILE: home, HOME: home });
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => (out += d));
  child.stderr.on('data', d => (out += d));
  const post = p => fetch(`http://127.0.0.1:${port}${p}`, { method: 'POST', headers: { 'x-golaam-token': 'stop-test', 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 's_none' }) });
  try {
    for (let i = 0; i < 100 && !/ready at/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    expect(out).toContain('ready at');
    expect(await (await post('/api/stop')).json()).toEqual({ ok: true, stopped: false });
    await new Promise(r => setTimeout(r, 1500));
    expect(out).not.toContain('stopping');
    expect(child.exitCode).toBeNull();
    expect((await post('/api/shutdown')).status).toBe(200);
    for (let i = 0; i < 100 && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    expect(out).toContain('golaam-next: stopping (asked to stop).');
    expect(child.exitCode).toBe(0);
    // golaam-next stop (golaam-common.ps1 Stop-Golaam) asks the same address.
    const common = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'golaam-common.ps1'), 'utf8');
    expect(common).toContain('/api/shutdown"');
    expect(common).not.toContain('/api/stop"');
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30_000);

// One request to the running server with a Host header of our choosing (fetch may not send our own Host).
function ask(port, { path: p = '/', host, method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: Number(port), path: p, method, headers: { ...headers, ...(host !== undefined ? { host } : {}) }, setHost: host === undefined }, res => {
      let body = '';
      res.on('data', d => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// Start a throwaway server (a throwaway home, no engine) and hand `run` its port.
async function withServer(token, run, prepare = () => {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-guard-'));
  prepare(path.join(home, 'golaam'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/_API_KEY$|_TOKEN$|^GOLAAM_|^OPENCODE_|^CLAUDE_|^ANTHROPIC_/.test(k)) env[k] = v;
  const port = String(39500 + Math.floor(Math.random() * 400));
  Object.assign(env, { GOLAAM_NEXT_HOME: path.join(home, 'golaam'), PORT: port, GOLAAM_WEB_TOKEN: token, GOLAAM_WEB_NO_ENGINE: '1', USERPROFILE: home, HOME: home });
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => (out += d));
  child.stderr.on('data', d => (out += d));
  try {
    for (let i = 0; i < 100 && !/ready at/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    expect(out).toContain('ready at');
    await run(port, () => out, path.join(home, 'golaam'));
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(home, { recursive: true, force: true });
  }
}

// Security review L1 (DNS rebinding): a request addressed to another site's name is refused, token or
// not; this computer's own names (127.0.0.1, localhost, [::1]) are answered as before.
test('a request addressed to another name is refused; 127.0.0.1 and localhost are answered', async () => {
  await withServer('guard-test', async port => {
    const token = { 'x-golaam-token': 'guard-test' };
    expect((await ask(port, { path: '/api/alive', host: `evil.example:${port}`, headers: token })).status).toBe(403);
    expect((await ask(port, { path: '/', host: `evil.example:${port}` })).status).toBe(403);
    expect((await ask(port, { path: '/api/page-channel?token=guard-test', host: `evil.example:${port}`, headers: { connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } })).status).not.toBe(101);
    expect((await ask(port, { path: '/api/alive', host: `127.0.0.1:${port}`, headers: token })).status).toBe(200);
    expect((await ask(port, { path: '/api/alive', host: `localhost:${port}`, headers: token })).status).toBe(200);
    expect((await ask(port, { path: '/', host: `[::1]:${port}` })).status).toBe(200);
  });
}, 30_000);

// Security review L3: a request that breaks the server gets plain words, never the error's own text
// (a stack, a path, a library's message); the details go to Golaam's log. A loopback name with a port
// no address can have breaks the address reading (new URL), past the Host check.
test('a request that breaks the server is told plainly; the details stay in the log', async () => {
  await withServer('fail-test', async (port, out) => {
    const answer = await ask(port, { path: '/api/alive', host: 'localhost:99999', headers: { 'x-golaam-token': 'fail-test' } });
    expect(answer.status).toBe(500);
    expect(answer.body).toBe('Something went wrong in Golaam. The details are in its log.');
    expect(answer.body).not.toContain('Invalid URL');
    await new Promise(r => setTimeout(r, 200));
    expect(out()).toContain('Invalid URL');
  });
}, 30_000);

// Security review M3: on a Mac or Linux, Golaam's home (chats, memory, files) is its owner's only:
// created so, and an existing one (made before this) closed at the next start. Windows: the
// profile folder is already its owner's (file modes mean nothing there).
test.skipIf(process.platform === 'win32')("Golaam's home is its owner's only, a new one and an existing one", async () => {
  // A new home: made by the server.
  await withServer('home-new', async (_port, _out, home) => {
    expect(fs.statSync(home).mode & 0o777).toBe(0o700);
  });
  // An existing home, made open before this: closed at the next start.
  await withServer('home-old', async (_port, _out, home) => {
    expect(fs.statSync(home).mode & 0o777).toBe(0o700);
  }, home => { fs.mkdirSync(home, { mode: 0o755 }); fs.chmodSync(home, 0o755); });
}, 40_000);

// Security L2: an opener gives the page a one-time code, never the key; the page swaps it once; a
// chat's picture opens in a new tab through a link code that opens only that picture. The real server.
test('the page opens with a one-time code; a picture through a link code; never the key in an address', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-codes-'));
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/_API_KEY$|_TOKEN$|^GOLAAM_|^OPENCODE_|^CLAUDE_|^ANTHROPIC_/.test(k)) env[k] = v;
  const port = String(39500 + Math.floor(Math.random() * 400));
  const golaamHome = path.join(home, 'golaam');
  Object.assign(env, { GOLAAM_NEXT_HOME: golaamHome, GOLAAM_CONFIG_DIR: golaamHome, PORT: port, GOLAAM_WEB_TOKEN: 'codes-test', GOLAAM_WEB_NO_ENGINE: '1', USERPROFILE: home, HOME: home });
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js');
  const child = spawn(process.execPath, [script], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', d => (out += d));
  child.stderr.on('data', d => (out += d));
  const base = `http://127.0.0.1:${port}`;
  const post = (p, body, key) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(key ? { 'x-golaam-token': key } : {}) }, body: JSON.stringify(body) });
  try {
    for (let i = 0; i < 100 && !/ready at/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
    // Only with the key is a code made.
    expect((await post('/api/open-code', {})).status).toBe(401);
    const { code } = await (await post('/api/open-code', {}, 'codes-test')).json();
    expect(typeof code).toBe('string');
    // The page swaps it for the key without one, once.
    expect(await (await post('/api/open-code/redeem', { code })).json()).toEqual({ token: 'codes-test' });
    expect((await post('/api/open-code/redeem', { code })).status).toBe(403);
    expect((await post('/api/open-code/redeem', { code: 'made-up' })).status).toBe(403);

    // A picture of a chat's, opened in a new tab: its link code opens it, and nothing else.
    const pictures = path.join(golaamHome, 'attachments');
    fs.mkdirSync(pictures, { recursive: true });
    const picture = path.join(pictures, 'made.png');
    fs.writeFileSync(picture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const address = `/api/image?path=${encodeURIComponent(picture)}`;
    expect((await fetch(base + address)).status).toBe(401);
    const link = await (await post('/api/open-code', { to: address }, 'codes-test')).json();
    const opened = await fetch(`${base}${address}&once=${link.code}`);
    expect(opened.status).toBe(200);
    expect(opened.headers.get('content-type')).toContain('image/png');
    expect((await fetch(`${base}/api/chats?once=${link.code}`)).status).toBe(401);
    expect((await post('/api/open-code/redeem', { code: link.code })).status).toBe(403);
    expect((await post('/api/open-code', { to: '/api/shutdown' }, 'codes-test')).status).toBe(400);
  } finally {
    child.kill();
    await new Promise(r => setTimeout(r, 300));
    fs.rmSync(home, { recursive: true, force: true });
  }
}, 30_000);
