// ─────────────────────────────────────────────────────────────────────────────
// The spend warning: your amount, and what the providers you pay for cost
// (board "Batch 2, drawn", C; C1a: only providers you tick; C2c: a day or a month)
// ─────────────────────────────────────────────────────────────────────────────
// GET /api/spend: { ok, settings, providers, spend }. PUT /api/spend { amount,
// period, providers }: saved to <home>/spend.json. Spend is the engine's cost
// per answer (the catalogue's prices) from the chat index (routes/chat-stats.mjs
// spendFrom), so only providers you say you pay for count: measured on the
// user's chats, the only cost was a list price for a model they use free.
// Off until a provider is ticked. The words: public/sections/spend.mjs.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { spendFrom } from './chat-stats.mjs';

const FILE = 'spend.json';
const DEFAULTS = { amount: 5, period: 'day', providers: [] };

export function createSpendRoutes({ home, engine, chats, readJson, now = () => Date.now() }) {
  const file = path.join(home, FILE);
  const read = () => {
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { amount: Number(s.amount) > 0 ? Number(s.amount) : DEFAULTS.amount, period: s.period === 'month' ? 'month' : 'day', providers: Array.isArray(s.providers) ? s.providers.filter(p => typeof p === 'string') : [] };
    } catch {
      return { ...DEFAULTS };
    }
  };
  const providerList = async () => (await engine.providers().catch(() => [])).map(p => ({ id: p.id, name: p.name ?? p.id }));

  async function answer() {
    const settings = read();
    return { ok: true, settings, providers: await providerList(), spend: spendFrom(await chats(), settings, now()) };
  }

  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/spend' || !['GET', 'PUT'].includes(req.method)) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      try {
        if (req.method === 'PUT') {
          const body = await readJson(req).catch(() => ({}));
          const amount = Number(body?.amount);
          if (!(amount > 0) || amount > 1_000_000) return json(400, { ok: false, error: 'Type an amount above 0.' });
          if (!['day', 'month'].includes(body?.period)) return json(400, { ok: false, error: 'A day or a month.' });
          const known = new Set((await providerList()).map(p => p.id));
          const providers = [...new Set(Array.isArray(body.providers) ? body.providers : [])].filter(p => known.has(p));
          const tmp = `${file}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify({ amount, period: body.period, providers }), 'utf8');
          fs.renameSync(tmp, file);
        }
        return json(200, await answer());
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not read your spending: ${err?.message ?? err}` });
      }
    },
  };
}
