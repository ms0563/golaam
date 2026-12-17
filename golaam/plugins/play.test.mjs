import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import plugin, { askPlay, PICKS_DESCRIPTION } from './play.mjs';

// The throwaway home of this folder's tests (test-home.ts).
const addonsFile = () => join(process.env.GOLAAM_CONFIG_DIR, 'play', 'addons.json');
const install = addons => {
  mkdirSync(join(process.env.GOLAAM_CONFIG_DIR, 'play'), { recursive: true });
  writeFileSync(addonsFile(), JSON.stringify({ version: 1, addons }));
};

describe('play_picks is offered only when it can work', () => {
  afterEach(() => rmSync(addonsFile(), { force: true }));

  test('no address of the server, or no add-on with a list: not offered (it would cost every message)', async () => {
    expect(await plugin.server({}, {})).toEqual({});
    expect(await plugin.server({}, { url: 'http://x', token: 't' })).toEqual({});
    install([{ key: 'k', manifest: { name: 'Streams only', catalogs: [] } }]);
    expect(await plugin.server({}, { url: 'http://x', token: 't' })).toEqual({});
  });

  test('an add-on that lists titles: offered, with its short description', async () => {
    install([{ key: 'k', manifest: { name: 'Cinemeta', catalogs: [{ type: 'movie', id: 'top' }] } }]);
    const { tool } = await plugin.server({}, { url: 'http://x', token: 't' });
    expect(Object.keys(tool)).toEqual(['play_picks']);
    expect(tool.play_picks.description).toBe(PICKS_DESCRIPTION);
    // It goes with every message once offered: keep it short.
    expect(PICKS_DESCRIPTION.length).toBeLessThan(480);
  });
});

describe("the tool asks golaam-next's server", () => {
  test('with its key, and gives the model the answer', async () => {
    const seen = [];
    const fetchImpl = async (url, init) => { seen.push({ url, token: init.headers['x-golaam-token'], body: JSON.parse(init.body) }); return { ok: true, json: async () => ({ output: '12 titles…' }) }; };
    expect(await askPlay({ url: 'http://127.0.0.1:1', token: 'tok', args: { action: 'browse' }, fetchImpl })).toBe('12 titles…');
    expect(seen).toEqual([{ url: 'http://127.0.0.1:1/api/play/picks/tool', token: 'tok', body: { args: { action: 'browse' } } }]);
  });

  test('a failure is one sentence, never a thrown error mid-chat', async () => {
    expect(await askPlay({ url: 'http://x', token: 't', args: {}, fetchImpl: async () => ({ ok: false, status: 401 }) })).toBe('Play could not answer (Golaam answered 401).');
    expect(await askPlay({ url: 'http://x', token: 't', args: {}, fetchImpl: async () => { throw new Error('refused'); } })).toBe('Play could not answer: refused');
  });
});
