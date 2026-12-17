// ─────────────────────────────────────────────────────────────────────────────
// /api/look: how Golaam looks on this computer (board "Titles, panel, theme", 2026-11-26, item 3)
// ─────────────────────────────────────────────────────────────────────────────
// Settings › Look's Theme: "system" (the computer's own light or dark: the default, as before),
// "dark" or "light". Kept in Golaam's home, not the browser, so the page in a browser and the app
// agree; the app reads the same file when it starts (golaam/app/main.cjs) for its window.
//
//   <home>/look.json   { theme }
//   GET  /api/look            → { ok, theme }
//   POST /api/look { theme }  → { ok, theme }
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

export const THEMES = ['system', 'dark', 'light'];
export const cleanTheme = value => (THEMES.includes(value) ? value : null);
const fileOf = home => path.join(home, 'look.json');

export function readLook(home) {
  try { return { theme: cleanTheme(JSON.parse(fs.readFileSync(fileOf(home), 'utf8'))?.theme) ?? 'system' }; }
  catch { return { theme: 'system' }; }
}

export function createLookRoutes({ home, readJson }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/look' || !['GET', 'POST'].includes(req.method)) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      if (req.method === 'GET') return json(200, { ok: true, ...readLook(home) });
      const theme = cleanTheme((await readJson(req).catch(() => ({})))?.theme);
      if (!theme) return json(400, { ok: false, error: 'A theme is "system", "dark" or "light".' });
      try {
        fs.mkdirSync(home, { recursive: true });
        fs.writeFileSync(fileOf(home), JSON.stringify({ theme }));
      } catch (err) {
        return json(500, { ok: false, error: `Golaam could not keep the theme: ${err?.message ?? err}` });
      }
      return json(200, { ok: true, theme });
    },
  };
}
