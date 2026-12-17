// Security L2: openers give Golaam's page a one-time code, never its key; a
// link code opens one picture only, for a minute.
import { describe, expect, test } from 'bun:test';
import { createOpenCodes, readyLine } from './open-codes.mjs';

const at = path => new URL(path, 'http://127.0.0.1:3747');

describe('one-time codes (routes/open-codes.mjs)', () => {
  test('a page code gives the key once, and only within a minute', () => {
    let t = 1_000;
    const codes = createOpenCodes({ token: 'the-key', readJson: async () => ({}), now: () => t });
    const code = codes.mint();
    expect(code).toMatch(/^[\w-]{32}$/);
    expect(codes.redeem(code)).toBe('the-key');
    expect(codes.redeem(code)).toBeNull();
    const late = codes.mint();
    t += 60_001;
    expect(codes.redeem(late)).toBeNull();
    expect(codes.redeem('')).toBeNull();
    expect(codes.redeem(undefined)).toBeNull();
    expect(codes.redeem('made-up')).toBeNull();
  });

  test('a link code opens only the picture it was made for, for a minute, and never gives the key', () => {
    let t = 0;
    const codes = createOpenCodes({ token: 'the-key', readJson: async () => ({}), now: () => t });
    const code = codes.mint(`/api/image?path=${encodeURIComponent('C:\\x y\\a.png')}`);
    expect(codes.opens('GET', at(`/api/image?path=${encodeURIComponent('C:\\x y\\a.png')}&once=${code}`))).toBe(true);
    // The same address however it is spelled (a + for a space); still usable within the minute.
    expect(codes.opens('GET', at(`/api/image?path=C%3A%5Cx+y%5Ca.png&once=${code}`))).toBe(true);
    expect(codes.opens('GET', at(`/api/image?path=${encodeURIComponent('C:\\other.png')}&once=${code}`))).toBe(false);
    expect(codes.opens('GET', at(`/api/image?path=${encodeURIComponent('C:\\x y\\a.png')}&more=1&once=${code}`))).toBe(false);
    expect(codes.opens('GET', at(`/api/video?path=${encodeURIComponent('C:\\x y\\a.png')}&once=${code}`))).toBe(false);
    expect(codes.opens('POST', at(`/api/image?path=${encodeURIComponent('C:\\x y\\a.png')}&once=${code}`))).toBe(false);
    expect(codes.redeem(code)).toBeNull();
    t += 60_001;
    expect(codes.opens('GET', at(`/api/image?path=${encodeURIComponent('C:\\x y\\a.png')}&once=${code}`))).toBe(false);
  });

  test('a page code opens no address; only pictures can be linked', () => {
    const codes = createOpenCodes({ token: 'k', readJson: async () => ({}) });
    const page = codes.mint();
    expect(codes.opens('GET', at(`/api/image?path=a.png&once=${page}`))).toBe(false);
    expect(codes.opens('GET', at(`/api/chats?once=${page}`))).toBe(false);
    expect(codes.mint('/api/chat')).toBeNull();
    expect(codes.mint('/api/shutdown')).toBeNull();
    expect(codes.mint('http://evil.example/api/image?path=a')).toBeNull();
    expect(codes.mint('//evil.example/api/image?path=a')).toBeNull();
  });

  test('the start line: the key on a screen a person watches, never in a log file', () => {
    expect(readyLine({ host: '127.0.0.1', port: 3747, token: 'k3y', screen: true })[0]).toBe('golaam-web ready at http://127.0.0.1:3747/?token=k3y');
    const logged = readyLine({ host: '127.0.0.1', port: 3747, token: 'k3y', screen: false }).join('\n');
    expect(logged).toContain('golaam-web ready at http://127.0.0.1:3747/');
    expect(logged).not.toContain('k3y');
  });
});
