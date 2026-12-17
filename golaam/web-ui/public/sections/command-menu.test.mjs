// What Enter does while the command menu is open (command-menu.mjs). 2026-12-16, walking through the setup:
// "/setup-golaam" typed whole and Enter pressed: the menu only filled the command in again (adding a space),
// nothing ran, and it took the send button.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { enterSends } from './command-menu.mjs';

const setup = { name: 'setup-golaam' };

describe('Enter in the command menu', () => {
  test('the whole command typed: Enter runs it', () => {
    expect(enterSends('/setup-golaam', setup)).toBe(true);
    expect(enterSends('  /Setup-Golaam ', setup)).toBe(true);
  });

  test('part of it typed: Enter fills it in, as before', () => {
    expect(enterSends('/se', setup)).toBe(false);
    expect(enterSends('/setup', setup)).toBe(false);
  });

  test('a plugin named with @ is always filled in, never sent', () => {
    expect(enterSends('@notion', { name: 'notion', mention: true })).toBe(false);
  });

  test('nothing highlighted: nothing to decide', () => {
    expect(enterSends('/setup-golaam', undefined)).toBe(false);
  });

  test('the composer asks it before filling in, and then sends as a normal Enter does', () => {
    const chat = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
    const at = chat.indexOf('enterSends($input.value, cmdMatches[cmdIndex])');
    expect(at).toBeGreaterThan(0);
    expect(chat.indexOf('pickCommand(cmdIndex);', at)).toBeGreaterThan(at);
  });
});
