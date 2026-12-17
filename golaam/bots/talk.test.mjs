import { describe, expect, test } from 'bun:test';
import { GROUP_MAX_MESSAGES, GROUP_MAX_ROUNDS, handoffPrefix, isPass, messagingProtocol, needsYou, parseHandoff, parseMentions, persona, responders, roomLine, roomPrompt, rotate } from './talk.mjs';

const members = [
  { name: 'reya', title: 'Researcher' },
  { name: 'kit', title: 'Coder' },
  { name: 'noor', title: 'Head Writer' },
];
const user = text => ({ from: { kind: 'user', name: 'User' }, text });
const said = (name, text) => ({ from: { kind: 'member', name }, text });

describe("Hermes' group chat rules, as they are", () => {
  test('the limits: 3 rounds, 10 messages a turn', () => {
    expect([GROUP_MAX_ROUNDS, GROUP_MAX_MESSAGES]).toEqual([3, 10]);
  });

  test('"(pass)", pass, pass., empty: silence; anything else is a reply', () => {
    for (const t of ['(pass)', 'pass', 'Pass.', '( pass )', '', '   ']) expect(isPass(t)).toBe(true);
    for (const t of ['I pass this to Kit', 'passing note: done']) expect(isPass(t)).toBe(false);
  });

  test('mentions by name, by title, by first word of a title; @everyone; never @user', () => {
    expect([...parseMentions('@kit and @Researcher', members).mentioned].sort()).toEqual(['kit', 'reya']);
    expect([...parseMentions('@head please', members).mentioned]).toEqual(['noor']);
    expect([...parseMentions('@headwriter', members).mentioned]).toEqual(['noor']);
    expect(parseMentions('hey @everyone', members).everyone).toBe(true);
    expect(parseMentions('@user decide', members).mentioned.size).toBe(0);
    expect(parseMentions('mail me at a@example.com', members).mentioned.size).toBe(0);
  });

  test('who answers: the mentioned since the user last wrote, else everyone; one pulled in joins', () => {
    expect(responders([user('Plan it')], members).map(m => m.name)).toEqual(['reya', 'kit', 'noor']);
    expect(responders([said('kit', 'old @noor'), user('@kit only')], members).map(m => m.name)).toEqual(['kit']);
    expect(responders([user('@kit only'), said('kit', '@noor I need copy')], members).map(m => m.name)).toEqual(['kit', 'noor']);
    expect(responders([user('@all go')], members)).toHaveLength(3);
  });

  test('a different member leads each round', () => {
    expect([0, 1, 2, 3].map(r => rotate(members, r)[0].name)).toEqual(['reya', 'kit', 'noor', 'reya']);
  });

  test('the room as a member sees it, and its turn prompt', () => {
    expect(roomLine(user('Plan it'), 'kit')).toBe('User (user): Plan it');
    expect(roomLine(said('kit', 'On it.'), 'kit')).toBe('kit (you): On it.');
    expect(roomLine(said('noor', 'Copy is in.'), 'kit')).toBe('noor: Copy is in.');
    const p = roomPrompt({ group: 'Launch crew', members, viewer: members[1], lines: ['User (user): Plan it'] });
    expect(p.split('\n')[0]).toBe('[Group chat: "Launch crew"] You are @kit, one participant in a group chat with Researcher (@reya), Head Writer (@noor) and the user.');
    expect(p).toContain('reply with exactly "(pass)"');
    expect(p).toContain('  User (user): Plan it');
  });

  test('a member writing @user needs the person; the user writing it does not', () => {
    expect(needsYou(said('noor', '@user €49 or €59?'))).toBe(true);
    expect(needsYou(user('@user'))).toBe(false);
  });
});

describe('a bot persona and handoffs', () => {
  test('who the bot is, and the protocol, with its teammates; Golaam gets only the protocol', () => {
    const roster = [{ name: 'golaam', isDefault: true }, { name: 'reya', title: 'Researcher', description: 'Cites sources' }, { name: 'kit', title: 'Coder' }];
    const p = persona(roster[1], roster);
    expect(p.startsWith('# Reya (Researcher)\n\n**Role:** Researcher\n**Mission:** Cites sources')).toBe(true);
    expect(p).toContain('use the message_bot tool');
    expect(p).toContain('- `kit` (Coder)');
    expect(p).not.toContain('- `reya`');
    expect(persona(roster[0], roster)).toBe(messagingProtocol('golaam', roster));
  });

  test('a handoff opens with who is writing, and reads back', () => {
    const line = `${handoffPrefix({ name: 'reya' })} does the page build?`;
    expect(line).toBe('Message from Reya (@reya): does the page build?');
    expect(parseHandoff(line)).toEqual({ from: 'reya', text: 'does the page build?' });
    expect(parseHandoff('Message from a friend: hi')).toBeNull();
  });
});

test('the protocol says an @name that is not a bot is a plugin, used through its own tools', () => {
  expect(messagingProtocol('reya', [{ name: 'reya' }, { name: 'kit' }])).toContain('An @name that is not one of the bots below is a plugin or a service: use its own tools, not message_bot.');
});
