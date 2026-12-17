import { describe, expect, test } from 'bun:test';
import { createReports, DESK_RETRY_MS, reportMessage } from './reports.mjs';

function setup({ finished = [], busy = () => false } = {}) {
  const turns = [];
  const asked = [];
  let release;
  const engine = {
    openChats: () => [{ chatId: 's_page', sessionID: 'ses_a', cwd: 'C:/work', mode: 'default' }, { chatId: 's_other', sessionID: 'ses_b', cwd: 'C:/w2', mode: 'plan' }],
    runTurn: async options => {
      turns.push(options);
      await new Promise(r => { release = r; });
      options.send('assistant_delta', { index: 0, text: 'Your notes are in notes.md.' });
      return { result: 'Your notes are in notes.md.' };
    },
  };
  const runActivity = async (args, body) => { asked.push([args, body]); const out = finished.splice(0); return { ok: true, finished: out }; };
  const reports = createReports({ engine, runActivity, busy, intervalMs: 60_000 });
  return { reports, turns, asked, release: () => release?.() };
}

describe("a chat is told when its handed-off work ends", () => {
  test('one hidden turn in that chat; what it says is kept once for the page', async () => {
    const s = setup({ finished: [{ sessionId: 'ses_a', id: 't_1', title: 'Read the brief', status: 'done', result: 'Wrote notes.md' }] });
    const looking = s.reports.look();
    await new Promise(r => setTimeout(r, 10));
    expect(s.asked[0]).toEqual([['reports'], { sessions: ['ses_a', 'ses_b'] }]);
    expect(s.turns[0]).toMatchObject({ chatId: 's_page', cwd: 'C:/work', mode: 'default', synthetic: true });
    expect(s.turns[0].message).toContain('"Read the brief" (t_1) finished. Its result:\nWrote notes.md');
    // A user's message in that chat waits for the report turn.
    let waited = false;
    const userTurn = s.reports.idle('s_page').then(() => { waited = true; });
    await new Promise(r => setTimeout(r, 10));
    expect(waited).toBe(false);
    s.release();
    await looking;
    await userTurn;
    expect(waited).toBe(true);
    expect(s.reports.take('s_page')).toEqual([{ text: 'Your notes are in notes.md.', taskId: 't_1' }]);
    expect(s.reports.take('s_page')).toEqual([]);
  });

  test("a chat whose user's turn runs is left alone", async () => {
    const s = setup({ busy: id => id === 's_page' });
    await s.reports.look();
    expect(s.asked[0][1]).toEqual({ sessions: ['ses_b'] });
  });

  test('what the chat reads, for a stopped or failed task', () => {
    expect(reportMessage({ id: 't', title: 'X', status: 'stopped' })).toContain('was stopped before it finished.');
    expect(reportMessage({ id: 't', title: 'X', status: 'failed', error: 'no key' })).toContain('did not finish: no key');
  });
});

describe("a bot's one chat is told too (golaam/bots: Hermes' Routines land in the bot's chat)", () => {
  test('not open yet: its saved session is continued, as the bot; its roster row hears what it said', async () => {
    const turns = [];
    const told = [];
    const engine = {
      openChats: () => [],
      runTurn: async options => { turns.push(options); return { sessionID: 'ses_reya', result: 'The digest is in digest.md.' }; },
    };
    const runActivity = async () => ({ ok: true, finished: [{ sessionId: 'ses_reya', id: 't_9', title: 'AI news digest', status: 'done', result: 'digest.md' }] });
    const reports = createReports({
      engine, runActivity, intervalMs: 60_000,
      extraChats: async () => [{ chatId: 'bot_reya', sessionID: 'ses_reya', cwd: 'C:/Golaam', mode: 'default', resume: true }],
      extrasFor: async chat => (chat.chatId === 'bot_reya' ? { system: 'You are Reya.', deny: { tools: ['Browser'] }, owner: { bot: 'reya', kind: 'chat' } } : {}),
      onTold: async (chat, turn) => told.push([chat.chatId, turn.result]),
    });
    await reports.look();
    expect(turns[0]).toMatchObject({ chatId: 'bot_reya', resume: 'ses_reya', system: 'You are Reya.', deny: { tools: ['Browser'] }, owner: { bot: 'reya', kind: 'chat' }, synthetic: true });
    expect(told).toEqual([['bot_reya', 'The digest is in digest.md.']]);
    expect(reports.take('bot_reya')).toEqual([{ text: 'The digest is in digest.md.', taskId: 't_9' }]);
  });
});

describe("Golaam's desk (board \"One Golaam: the front desk\", step 1): what Activity noticed, told in Golaam's one chat", () => {
  const golaam = { chatId: 'bot_golaam', sessionID: 'ses_g', cwd: 'C:/home', mode: 'default', resume: true };
  function desk({ pending = [{ id: 'n_a_000001', title: 'TU Delft invited you' }], turn = { result: 'TU Delft invited you to an interview on 4 Nov. Shall I draft the reply?', userMessageID: 'msg_p1', sessionID: 'ses_g' }, busy = () => false, chat = golaam } = {}) {
    const turns = [];
    const asked = [];
    const told = [];
    let clock = 1_000_000;
    const engine = { openChats: () => [], runTurn: async o => { turns.push(o); if (turn instanceof Error) throw turn; o.send('assistant_delta', { index: 0, text: turn.result ?? '' }); return turn; } };
    const runActivity = async (args, body) => {
      asked.push([args, body]);
      if (args[0] === 'reports') return { ok: true, finished: [] };
      if (body.action === 'pending') return { ok: true, notices: pending, message: pending.length ? 'hidden: what came in' : '' };
      if (body.action === 'told') return { ok: true, facts: [{ noticeId: 'n_a_000001', title: 'TU Delft invited you', changed: 'TU Delft → invited', undoable: true }] };
      return { ok: true };
    };
    const reports = createReports({ engine, runActivity, busy, intervalMs: 60_000, deskChat: async () => chat, extrasFor: async () => ({ system: 'You are Golaam', owner: { bot: 'golaam', kind: 'chat' } }), onTold: async (c, t) => told.push([c.chatId, t.result]), now: () => clock });
    return { reports, turns, asked, told, tick: ms => { clock += ms; } };
  }

  test('one hidden turn in Golaam\'s chat, as Golaam, in "Never ask": it can talk, never act', async () => {
    const s = desk();
    await s.reports.look();
    expect(s.turns).toHaveLength(1);
    expect(s.turns[0]).toMatchObject({ chatId: 'bot_golaam', resume: 'ses_g', mode: 'dontAsk', synthetic: true, message: 'hidden: what came in', system: 'You are Golaam' });
    // Not a real deny rule: helpers copy those into later turns (opencode-modes.mjs).
    expect(s.turns[0].deny).toBeUndefined();
  });

  test('told: the notices kept under the hidden message\'s id; what Golaam said, with its facts, for the page; its row hears it', async () => {
    const s = desk();
    await s.reports.look();
    expect(s.asked.find(a => a[1]?.action === 'told')[1]).toEqual({ action: 'told', ids: ['n_a_000001'], prompt: 'msg_p1' });
    expect(s.reports.take('bot_golaam')).toEqual([{ text: 'TU Delft invited you to an interview on 4 Nov. Shall I draft the reply?', desk: [{ noticeId: 'n_a_000001', title: 'TU Delft invited you', changed: 'TU Delft → invited', undoable: true }] }]);
    expect(s.told).toEqual([['bot_golaam', 'TU Delft invited you to an interview on 4 Nov. Shall I draft the reply?']]);
  });

  test('Golaam\'s chat in use: the desk waits for it; nothing new: no turn', async () => {
    const busy = desk({ busy: id => id === 'bot_golaam' });
    await busy.reports.look();
    expect(busy.turns).toEqual([]);
    const quiet = desk({ pending: [] });
    await quiet.reports.look();
    expect(quiet.turns).toEqual([]);
  });

  test('Golaam has no chat yet: the first told message starts it', async () => {
    const s = desk({ chat: { ...golaam, sessionID: null, resume: false } });
    await s.reports.look();
    expect(s.turns[0].resume).toBeUndefined();
    expect(s.turns[0].chatId).toBe('bot_golaam');
  });

  test('a model that cannot answer: nothing marked told, and no new try for ten minutes (not every few seconds)', async () => {
    const s = desk({ turn: { isError: true, error: 'limit reached' } });
    await s.reports.look();
    expect(s.asked.some(a => a[1]?.action === 'told')).toBe(false);
    await s.reports.look();
    expect(s.turns).toHaveLength(1);
    s.tick(DESK_RETRY_MS + 1);
    await s.reports.look();
    expect(s.turns).toHaveLength(2);
  });
});
