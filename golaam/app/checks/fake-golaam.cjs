// A stand-in for Golaam's server (web-ui/server.js), for checks/break-it-probe.cjs: the few things the app
// asks of it, and nothing else. Started by the app itself, as it starts Golaam (main.cjs findOrStartGolaam,
// through GOLAAM_BUN), so the app's own start road is what is measured. Run as Node (ELECTRON_RUN_AS_NODE).
//   GOLAAM_NEXT_HOME   the throwaway home: web-server.json written there, as server-file.mjs writes it
//   GN_FAKE            'ok' (default) serves; 'exit' writes a line to its error log and ends at once (a broken install)
//   GN_FAKE_PAGE_FAILS the first N loads of the page break off (the page fails to load)
//   GN_FAKE_DOWNLOADS  the folder /api/browser/info names for downloads (golaamBrowser.ts downloadsDir)
// Each start is counted in <home>/fake-starts (one line per start: its pid), so a check sees a restart.
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const home = process.env.GOLAAM_NEXT_HOME;
fs.appendFileSync(path.join(home, 'fake-starts'), `${process.pid}\n`);
if (process.env.GN_FAKE === 'exit') {
  console.error('error: Cannot find module (a stand-in for a broken install)');
  process.exit(1);
}

const token = crypto.randomBytes(16).toString('hex');
const codes = new Set();
let pageFails = Number(process.env.GN_FAKE_PAGE_FAILS) || 0;
const PAGE = '<!doctype html><title>Golaam</title><body><h1 id="golaam">Golaam (stand-in)</h1></body>';

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (url.pathname === '/') {
    // GN_FAKE_PAGE_FAILS: the first N loads of the page break off (the page fails to load).
    if (pageFails > 0) { pageFails--; req.socket.destroy(); return; }
    // The page opens with a one-time code (routes/open-codes.mjs): one use.
    const code = url.searchParams.get('code');
    if (code && !codes.delete(code)) { res.writeHead(403); res.end('used code'); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(PAGE);
    return;
  }
  if (req.headers['x-golaam-token'] !== token) return json(403, { ok: false });
  if (url.pathname === '/api/alive') return json(200, { ok: true, name: 'Golaam', pid: process.pid });
  if (url.pathname === '/api/open-code' && req.method === 'POST') {
    const code = crypto.randomBytes(8).toString('hex');
    codes.add(code);
    return json(200, { code });
  }
  if (url.pathname === '/api/browser/info') return json(200, { ok: true, downloads: process.env.GN_FAKE_DOWNLOADS || '' });
  if (url.pathname === '/api/activity') return json(200, { counts: { needsYou: 0 }, notices: [] });
  if (url.pathname === '/api/activity/tell') return json(200, { items: [] });
  return json(200, { ok: true });
});

server.listen(0, '127.0.0.1', () => {
  const port = server.address().port;
  fs.writeFileSync(path.join(home, 'web-server.json'), JSON.stringify({ port, token, pid: process.pid, url: `http://127.0.0.1:${port}/`, startedAt: Date.now() }));
});
// Stopped on purpose (SIGTERM, as golaam-next stop): the file goes, as server.js removes it. Killed: it stays.
process.on('SIGTERM', () => { try { fs.rmSync(path.join(home, 'web-server.json'), { force: true }); } catch { /* gone */ } process.exit(0); });
