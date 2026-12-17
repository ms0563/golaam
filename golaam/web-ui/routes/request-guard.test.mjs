import { describe, expect, test } from 'bun:test';
import { hostAllowed, hostName, listensLocally } from './request-guard.mjs';

// Security review L1: DNS rebinding. Golaam on this computer answers only requests addressed to it.
describe('which Host a request may name', () => {
  test("this computer's own names, on any port", () => {
    for (const host of ['127.0.0.1:3747', 'localhost:3747', 'LOCALHOST:3800', '[::1]:3747', '127.0.0.1', 'localhost']) {
      expect(hostAllowed(host, '127.0.0.1')).toBe(true);
    }
  });
  test('another name (a rebinding site), none, or a broken one: refused', () => {
    for (const host of ['evil.example:3747', 'evil.example', '127.0.0.1.evil.example:3747', 'localhost.evil.example', '', undefined, '[', '[::1', '192.168.1.5:3747']) {
      expect(hostAllowed(host, '127.0.0.1')).toBe(false);
    }
  });
  test('put on the network on purpose: every name (the token is the gate)', () => {
    expect(listensLocally('0.0.0.0')).toBe(false);
    expect(hostAllowed('golaam.lan:3747', '0.0.0.0')).toBe(true);
    expect(hostAllowed('192.168.1.5:3747', '192.168.1.5')).toBe(true);
  });
  test('a name without its port', () => {
    expect(hostName('Localhost:3747')).toBe('localhost');
    expect(hostName('[::1]:3747')).toBe('[::1]');
    expect(hostName('[broken')).toBe('');
  });
});
