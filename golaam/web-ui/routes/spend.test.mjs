import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSpendRoutes } from './spend.mjs';

// Board "Batch 2, drawn", C (C1a, C2c): the amount and the providers you pay for, kept in <home>/spend.json.
let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-spend-')); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const now = Date.parse('2026-10-14T12:00:00');
const chats = async () => ({ a: { costs: { '2026-10-14': { openrouter: 5.12, nvidia: 0.2 } } } });
const engine = { providers: async () => [{ id: 'openrouter', name: 'OpenRouter' }, { id: 'nvidia', name: 'NVIDIA' }, { id: 'github-copilot', name: 'GitHub Copilot' }] };
const routesFor = () => createSpendRoutes({ home, engine, chats, readJson: async req => req.body, now: () => now });
async function call(routes, method, body) {
  const res = { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; } };
  const handled = await routes.handle({ method, body }, res, new URL('http://x/api/spend'));
  return { handled, status: res.status, json: res.status ? JSON.parse(res.body) : undefined };
}

describe('/api/spend', () => {
  test('off at first: nothing ticked; the providers you could tick, with their names', async () => {
    const { json } = await call(routesFor(), 'GET');
    expect(json).toEqual({
      ok: true,
      settings: { amount: 5, period: 'day', providers: [] },
      providers: [{ id: 'openrouter', name: 'OpenRouter' }, { id: 'nvidia', name: 'NVIDIA' }, { id: 'github-copilot', name: 'GitHub Copilot' }],
      spend: { on: false },
    });
  });

  test('saved, and counted: only what you ticked', async () => {
    const routes = routesFor();
    const saved = await call(routes, 'PUT', { amount: '5', period: 'day', providers: ['openrouter', 'not-a-provider'] });
    expect(saved.json.settings).toEqual({ amount: 5, period: 'day', providers: ['openrouter'] });
    expect(saved.json.spend).toMatchObject({ on: true, spent: 5.12, over: true, providers: ['openrouter'] });
    expect(JSON.parse(fs.readFileSync(path.join(home, 'spend.json'), 'utf8'))).toEqual({ amount: 5, period: 'day', providers: ['openrouter'] });
    expect((await call(routesFor(), 'GET')).json.spend.spent).toBe(5.12);
  });

  test('a bad amount or period is refused in words; other paths are not this route', async () => {
    expect((await call(routesFor(), 'PUT', { amount: -1, period: 'day', providers: [] })).status).toBe(400);
    expect((await call(routesFor(), 'PUT', { amount: 5, period: 'week', providers: [] })).status).toBe(400);
    const res = { writeHead() { return this; }, end() {} };
    expect(await routesFor().handle({ method: 'GET' }, res, new URL('http://x/api/spends'))).toBe(false);
  });
});
