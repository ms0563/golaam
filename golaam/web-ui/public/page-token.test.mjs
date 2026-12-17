// Security L2: the page swaps an opener's one-time code for Golaam's key, and
// keeps neither in the address bar; a picture opens through a link code.
import { describe, expect, test } from 'bun:test';
import { oneTimeAddress, pageToken } from './page-token.mjs';

const memory = (kept = {}) => ({ getItem: k => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; }, kept });

describe('the page key (public/page-token.mjs)', () => {
  test('?code= is swapped once for the key, and leaves the address at once', async () => {
    const storage = memory();
    const replaced = [];
    const asked = [];
    const fetchImpl = async (url, init) => {
      asked.push([url, JSON.parse(init.body)]);
      return { ok: true, json: async () => ({ token: 'the-key' }) };
    };
    const token = await pageToken({ href: 'http://127.0.0.1:3747/?code=c0de&open=activity&playerDebug=1#x', storage, replace: a => replaced.push(a), fetchImpl });
    expect(token).toBe('the-key');
    expect(asked).toEqual([['/api/open-code/redeem', { code: 'c0de' }]]);
    expect(replaced).toEqual(['/?open=activity&playerDebug=1#x']);
    expect(storage.kept.golaamWebToken).toBe('the-key');
  });

  test('a used or old code: what was kept (a reload), else nothing', async () => {
    const refused = async () => ({ ok: false, json: async () => ({ error: 'used' }) });
    expect(await pageToken({ href: 'http://h/?code=old', storage: memory({ golaamWebToken: 'kept' }), replace: () => {}, fetchImpl: refused })).toBe('kept');
    expect(await pageToken({ href: 'http://h/?code=old', storage: memory(), replace: () => {}, fetchImpl: refused })).toBe('');
    const down = async () => { throw new Error('not answering'); };
    expect(await pageToken({ href: 'http://h/?code=old', storage: memory(), replace: () => {}, fetchImpl: down })).toBe('');
  });

  test('?token= (a screen\'s printed address) still works and leaves the address; no address: what was kept', async () => {
    const replaced = [];
    const never = async () => { throw new Error('not asked'); };
    expect(await pageToken({ href: 'http://h/?token=t&playerDebug=1', storage: memory(), replace: a => replaced.push(a), fetchImpl: never })).toBe('t');
    expect(replaced).toEqual(['/?playerDebug=1']);
    expect(await pageToken({ href: 'http://h/', storage: memory({ golaamWebToken: 'kept' }), replace: a => replaced.push(a), fetchImpl: never })).toBe('kept');
    expect(replaced).toHaveLength(1);
  });

  test("a picture's new-tab link carries a link code, never the key", async () => {
    let sent;
    const fetchImpl = async (url, init) => {
      sent = { url, key: init.headers['X-Golaam-Token'], body: JSON.parse(init.body) };
      return { ok: true, json: async () => ({ code: 'l1nk' }) };
    };
    const address = await oneTimeAddress('/api/image?path=a%20b.png', 'the-key', fetchImpl);
    expect(address).toBe('/api/image?path=a%20b.png&once=l1nk');
    expect(address).not.toContain('the-key');
    expect(sent).toEqual({ url: '/api/open-code', key: 'the-key', body: { to: '/api/image?path=a%20b.png' } });
    expect(await oneTimeAddress('/api/image?path=a', 'k', async () => ({ ok: false, json: async () => ({}) }))).toBeNull();
  });
});
