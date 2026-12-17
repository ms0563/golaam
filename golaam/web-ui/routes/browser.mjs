// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser, for the chat's card (board 16): the page's picture, and
// Take control / Give back. The browser itself is the CLI's
// (src/services/browser/golaamBrowser.ts); control goes through browser-cli.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

/** A tab's id as golaamBrowser.ts writes it: the start of its DevTools target id. */
const TAB = /^[0-9a-f]{8}$/;

export const browserScript = dirname => path.join(dirname, 'browser-cli.mjs');

/**
 * @param {{ configHome: string, runBrowser: (args: string[]) => Promise<object>, onChatGptSignedOut?: () => Promise<void> }} deps
 *   onChatGptSignedOut: ChatGPT's sign-in went (signed out of chatgpt.com, or
 *   every sign-in forgotten): OpenCode restarts without ChatGPT Web.
 */
export function createBrowserRoutes({ configHome, runBrowser, runBrowserLong = runBrowser, onChatGptSignedOut = async () => {} }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/browser')) return false;
    if (req.method === 'GET' && url.pathname === '/api/browser/shot') {
      const tab = url.searchParams.get('tab') ?? '';
      if (!TAB.test(tab)) { json(res, 400, { ok: false, error: 'No such tab.' }); return true; }
      const file = path.join(configHome, 'browser', 'shots', `${tab}.jpg`);
      fs.readFile(file, (error, bytes) => {
        if (error) { json(res, 404, { ok: false, error: 'No picture of that tab yet.' }); return; }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        res.end(bytes);
      });
      return true;
    }
    if (url.pathname === '/api/browser/control') {
      if (req.method === 'GET') { json(res, 200, await runBrowser(['control', 'state'])); return true; }
      if (req.method === 'POST') {
        const verb = url.searchParams.get('take') === '1' ? 'take' : 'give';
        const answer = await runBrowser(['control', verb]);
        json(res, answer.ok ? 200 : 500, answer);
        return true;
      }
    }
    // Settings → Browser (board 19).
    if (req.method === 'GET' && url.pathname === '/api/browser/info') { json(res, 200, await runBrowser(['info'])); return true; }
    // The Golaam app's first start: the sign-ins of Golaam's browser before it, carried in once (golaamBrowser.ts
    // carryIntoApp; the user's choice, 2026-11-04). It may start that browser out of sight: the long wait.
    if (req.method === 'POST' && url.pathname === '/api/browser/carry-into-app') {
      json(res, 200, await runBrowserLong(['carry-into-app']));
      return true;
    }
    // Sign in again, in the app (board "App browser panel" 5): open a site's page handed to you, Done, or cancel.
    if (req.method === 'POST' && url.pathname === '/api/browser/sign-in') {
      const site = (url.searchParams.get('site') ?? '').toLowerCase();
      const step = url.searchParams.get('step') ?? '';
      if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(site) || site.length > 253) { json(res, 400, { ok: false, error: 'No such site.' }); return true; }
      if (!['open', 'done', 'cancel'].includes(step)) { json(res, 400, { ok: false, error: 'No such step.' }); return true; }
      json(res, 200, await runBrowser(['sign-in', step, site]));
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/browser/sign-out') {
      const site = (url.searchParams.get('site') ?? '').toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(site)) { json(res, 400, { ok: false, error: 'No such site.' }); return true; }
      const answer = await runBrowser(['sign-out', site]);
      if (answer?.ok && site === 'chatgpt.com') await onChatGptSignedOut().catch(() => {});
      json(res, 200, answer);
      return true;
    }
    // How it shows (board 22): read here, it is one small file; changed through the CLI, which closes a running browser.
    if (url.pathname === '/api/browser/mode') {
      if (req.method === 'GET') {
        let mode = 'inside';
        try { if (JSON.parse(fs.readFileSync(path.join(configHome, 'browser', 'settings.json'), 'utf8')).mode === 'window') mode = 'window'; } catch { /* the default */ }
        json(res, 200, { ok: true, mode });
        return true;
      }
      if (req.method === 'POST') {
        const to = url.searchParams.get('to');
        if (to !== 'inside' && to !== 'window') { json(res, 400, { ok: false, error: 'Inside or window.' }); return true; }
        const answer = await runBrowser(['mode', to]);
        json(res, answer.ok ? 200 : 500, answer);
        return true;
      }
    }
    // A clean browser, or your browser's own extensions and account (board 19).
    if (req.method === 'POST' && url.pathname === '/api/browser/clean') {
      const to = url.searchParams.get('to');
      if (to !== 'on' && to !== 'off') { json(res, 400, { ok: false, error: 'On or off.' }); return true; }
      const answer = await runBrowser(['clean', to]);
      json(res, answer.ok ? 200 : 500, answer);
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/browser/forget') {
      const answer = await runBrowser(['forget']);
      if (answer?.ok) await onChatGptSignedOut().catch(() => {});
      json(res, 200, answer);
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/api/browser/ask') { json(res, 200, await runBrowser(['ask'])); return true; }
    if (req.method === 'POST' && url.pathname === '/api/browser/sites') {
      const host = (url.searchParams.get('host') ?? '').toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(host)) { json(res, 400, { ok: false, error: 'No such site.' }); return true; }
      json(res, 200, await runBrowser(['allow-site', host]));
      return true;
    }
    // "Ask again" in Settings → Browser: the undo of "Always on this site".
    if (req.method === 'POST' && url.pathname === '/api/browser/sites/ask-again') {
      const host = (url.searchParams.get('host') ?? '').toLowerCase();
      if (!/^[a-z0-9.-]{1,253}$/.test(host)) { json(res, 400, { ok: false, error: 'No such site.' }); return true; }
      json(res, 200, await runBrowser(['disallow-site', host]));
      return true;
    }
    json(res, 404, { ok: false, error: 'Not found.' });
    return true;
  }

  return { handle };
}
