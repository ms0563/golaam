import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { activityScript, createActivityRoutes, createActivityRunner } from './activity.mjs';

const webUi = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

function call(routes, method, url, body) {
  const res = { status: 0, body: undefined, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
  return routes.handle({ method }, res, new URL(`http://x${url}`)).then(handled => ({ handled, ...res }));
}

describe('the routes hold nothing; they ask the CLI', () => {
  const asked = [];
  const routes = createActivityRoutes({
    runActivity: async (args, stdin) => { asked.push({ args, stdin }); return { ok: true, items: [] }; },
    readJson: async () => ({ decision: 'approve', content: 'Dear Acme team,', alwaysAllow: true, path: '/etc' }),
  });

  test('today, and the last 30 days', async () => {
    asked.length = 0;
    await call(routes, 'GET', '/api/activity');
    await call(routes, 'GET', '/api/activity/all');
    expect(asked.map(a => a.args)).toEqual([['today'], ['all']]);
  });

  test('a review\'s answer passes on only what an answer holds', async () => {
    asked.length = 0;
    const res = await call(routes, 'POST', '/api/activity/tasks/t_mue79fr0_d4b920/reviews/r_mue7a1b2_0a1b2c');
    expect(res.status).toBe(200);
    expect(asked[0]).toEqual({ args: ['answer'], stdin: { taskId: 't_mue79fr0_d4b920', reviewId: 'r_mue7a1b2_0a1b2c', decision: 'approve', content: 'Dear Acme team,', command: undefined, alwaysAllow: true } });
  });

  test('an id that is not a task\'s or a review\'s never reaches the CLI', async () => {
    asked.length = 0;
    expect((await call(routes, 'POST', '/api/activity/tasks/..%2F..%2Fx/stop')).status).toBe(404);
    expect((await call(routes, 'POST', '/api/activity/tasks/t_mue79fr0_d4b920/reviews/nope')).status).toBe(404);
    expect(asked).toEqual([]);
  });

  test('stop', async () => {
    asked.length = 0;
    await call(routes, 'POST', '/api/activity/tasks/t_mue79fr0_d4b920/stop');
    expect(asked[0].args).toEqual(['stop', 't_mue79fr0_d4b920']);
    // A running research is stopped here too (board "Steer a research run"): by its run id.
    asked.length = 0;
    await call(routes, 'POST', '/api/activity/tasks/2026-10-15-120840-2/stop');
    expect(asked[0].args).toEqual(['stop', '2026-10-15-120840-2']);
  });

  test('Remove from Activity: a phone chat by its key; nothing else reaches the CLI (board 26 B)', async () => {
    asked.length = 0;
    await call(routes, 'POST', '/api/activity/chats/c_mue79fr0/forget');
    expect(asked.map(x => x.args)).toEqual([['forget-chat', 'c_mue79fr0']]);
    expect((await call(routes, 'POST', '/api/activity/chats/..%2Fx/forget')).status).toBe(404);
    expect((await call(routes, 'POST', '/api/activity/chats/t_mue79fr0_d4b920/forget')).status).toBe(404);
    expect(asked).toHaveLength(1);
  });

  test('schedules: each action by its id; anything else never reaches the CLI', async () => {
    asked.length = 0;
    await call(routes, 'GET', '/api/activity/scheduled');
    await call(routes, 'GET', '/api/activity/notices');
    await call(routes, 'POST', '/api/activity/schedules/s_muejresl_b58231/run');
    await call(routes, 'POST', '/api/activity/schedules/s_heartbeat/pause');
    expect(asked.map(a => a.args)).toEqual([['scheduled'], ['notices'], ['schedule'], ['schedule']]);
    expect(asked[2].stdin).toEqual({ id: 's_muejresl_b58231', action: 'run', patch: undefined });
    asked.length = 0;
    expect((await call(routes, 'POST', '/api/activity/schedules/..%2Fx/run')).status).toBe(404);
    expect((await call(routes, 'POST', '/api/activity/schedules/s_muejresl_b58231/explode')).status).toBe(404);
    expect(asked).toEqual([]);
  });

  // Board "What Golaam did while you were away" (5.1): one change undone, "put back anyway", or all that can be.
  test("a run's changes: Undo one, anyway, or all; nothing but a task's id reaches the helper", async () => {
    asked.length = 0;
    await call(routes, 'POST', '/api/activity/tasks/t_mh2abc_a1b2c3/undo?n=2');
    await call(routes, 'POST', '/api/activity/tasks/t_mh2abc_a1b2c3/undo?n=2&force=1');
    await call(routes, 'POST', '/api/activity/tasks/t_mh2abc_a1b2c3/undo?all=1');
    expect(asked).toEqual([
      { args: ['trail-undo'], stdin: { taskId: 't_mh2abc_a1b2c3', n: 2, force: false, all: false } },
      { args: ['trail-undo'], stdin: { taskId: 't_mh2abc_a1b2c3', n: 2, force: true, all: false } },
      { args: ['trail-undo'], stdin: { taskId: 't_mh2abc_a1b2c3', n: 0, force: false, all: true } },
    ]);
    asked.length = 0;
    expect((await call(routes, 'POST', '/api/activity/tasks/..%2Fx/undo?n=1')).status).toBe(404);
    expect(asked).toEqual([]);
  });

  test('the look: Undo by a notice id; the mailbox, its password only on its way in (board "Dots, Bots and Muse", 1)', async () => {
    asked.length = 0;
    await call(routes, 'POST', '/api/activity/notices/n_mh2abc_a1b2c3/undo');
    expect(asked).toEqual([{ args: ['undo'], stdin: { id: 'n_mh2abc_a1b2c3' } }]);
    asked.length = 0;
    expect((await call(routes, 'POST', '/api/activity/notices/..%2Fx/undo')).handled).toBe(false);
    expect(asked).toEqual([]);
    const long = [];
    const mail = createActivityRoutes({
      runActivity: async (args, stdin) => { asked.push({ args, stdin }); return { ok: true }; },
      runLong: async (args, stdin) => { long.push({ args, stdin }); return { ok: true }; },
      readJson: async () => ({ address: 'ana@gmail.com', password: 'abcd efgh', port: '993', extra: 'x' }),
    });
    await call(mail, 'GET', '/api/activity/mail');
    await call(mail, 'DELETE', '/api/activity/mail');
    await call(mail, 'POST', '/api/activity/mail');
    expect(asked).toEqual([{ args: ['mail'], stdin: { action: 'state' } }, { args: ['mail'], stdin: { action: 'remove' } }]);
    // Saving signs in first: the longer wait; only the fields a mailbox has, a port only as a number.
    expect(long).toEqual([{ args: ['mail'], stdin: { action: 'save', address: 'ana@gmail.com', host: undefined, port: undefined, smtpHost: undefined, smtpPort: undefined, password: 'abcd efgh' } }]);
  });

  test('Your mail (board "Mail at the desk"): the sending server passed on; a saved or removed mailbox starts the engine again, so the Mail tool comes or goes', async () => {
    const long = [];
    let changed = 0;
    let ok = true;
    const mail = createActivityRoutes({
      runActivity: async () => ({ ok }),
      runLong: async (args, stdin) => { long.push(stdin); return { ok }; },
      readJson: async () => ({ address: 'me@uni.example', host: 'imap.uni.example', port: 993, smtpHost: 'smtp.uni.example', smtpPort: 587, password: 'pw' }),
      onMailChange: () => { changed++; },
    });
    await call(mail, 'POST', '/api/activity/mail');
    expect(long[0]).toMatchObject({ smtpHost: 'smtp.uni.example', smtpPort: 587 });
    await call(mail, 'DELETE', '/api/activity/mail');
    await call(mail, 'GET', '/api/activity/mail');
    expect(changed).toBe(2);
    ok = false;
    await call(mail, 'POST', '/api/activity/mail');
    expect(changed).toBe(2);
  });

  test('run mode is open or computer, nothing else', async () => {
    const pick = runMode => createActivityRoutes({
      runActivity: async args => { asked.push({ args }); return { ok: true }; },
      readJson: async () => ({ runMode }),
    });
    asked.length = 0;
    expect((await call(pick('computer'), 'POST', '/api/activity/runmode')).status).toBe(200);
    expect((await call(pick('always'), 'POST', '/api/activity/runmode')).status).toBe(400);
    expect(asked.map(a => a.args)).toEqual([['runmode', 'computer']]);
  });

  test('Telegram: one action at a time, and only the fields each needs', async () => {
    const send = body => createActivityRoutes({
      runActivity: async (args, stdin) => { asked.push({ args, stdin }); return { ok: true }; },
      readJson: async () => body,
    });
    asked.length = 0;
    await call(send(undefined), 'GET', '/api/activity/telegram');
    await call(send({ action: 'connect', token: '123:abc', extra: 'x' }), 'POST', '/api/activity/telegram');
    await call(send({ action: 'sends', sends: { new: false, chat: 'yes', evil: true } }), 'POST', '/api/activity/telegram');
    expect(asked.map(a => a.stdin)).toEqual([{ action: 'status' }, { action: 'connect', token: '123:abc' }, { action: 'sends', sends: { new: false } }]);
    asked.length = 0;
    expect((await call(send({ action: 'rm -rf' }), 'POST', '/api/activity/telegram')).status).toBe(400);
    expect(asked).toEqual([]);
  });

  test("Studio's Send to my phone: one file and its words, nothing else passed on", async () => {
    const send = body => createActivityRoutes({
      runActivity: async (args, stdin) => { asked.push({ args, stdin }); return { ok: true }; },
      readJson: async () => body,
    });
    asked.length = 0;
    await call(send({ action: 'send', path: 'C:/h/studio/a.mp4', caption: 'Hi', token: 'x' }), 'POST', '/api/activity/telegram');
    expect(asked.map(a => [a.args, a.stdin])).toEqual([[['telegram'], { action: 'send', path: 'C:/h/studio/a.mp4', caption: 'Hi' }]]);
  });

  test('other paths are left alone', async () => {
    expect((await call(routes, 'GET', '/api/activityx')).handled).toBe(false);
  });
});

// The Golaam app's notifications on the phone's road (activity/tell.ts; decision 0003, point 3).
describe('what Golaam tells, for a channel other than the phone', () => {
  const asked = [];
  const routes = createActivityRoutes({
    runActivity: async (args, stdin) => { asked.push({ args, stdin }); return { ok: true, items: [] }; },
    readJson: async () => ({ channel: 'app', items: [{ kind: 'notice', id: 'n1' }] }),
  });
  test('what it has not told yet, and what it told, for the channel named', async () => {
    asked.length = 0;
    await call(routes, 'GET', '/api/activity/tell?channel=app');
    await call(routes, 'POST', '/api/activity/told');
    expect(asked).toEqual([{ args: ['tell', 'app'], stdin: undefined }, { args: ['told', 'app'], stdin: { items: [{ kind: 'notice', id: 'n1' }] } }]);
  });
  test('a channel that is not a word never reaches the CLI', async () => {
    asked.length = 0;
    expect((await call(routes, 'GET', '/api/activity/tell?channel=../x')).status).toBe(400);
    expect((await call(routes, 'GET', '/api/activity/tell')).status).toBe(400);
    expect(asked).toEqual([]);
  });
});

describe('through the CLI, for real', () => {
  let home;
  beforeAll(() => { home = mkdtempSync(path.join(os.tmpdir(), 'golaam-activity-route-')); });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  test('the app is told what came after it first asked, in a notification\'s words, once', async () => {
    // Its own home: the notice it adds would be in the others' empty one.
    const own = mkdtempSync(path.join(os.tmpdir(), 'golaam-activity-tell-'));
    afterAll(() => rmSync(own, { recursive: true, force: true }));
    const env = { ...process.env, GOLAAM_CONFIG_DIR: own };
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env });
    expect(await run(['tell', 'phone'])).toEqual({ ok: false, error: 'No such channel.' });
    expect(await run(['tell', 'app'])).toEqual({ ok: true, items: [] });
    // A road's reminder noticed after that, as the runner writes one.
    const notices = path.join(webUi, '..', 'src', 'services', 'activity', 'notices.ts').replace(/\\/g, '/');
    const added = Bun.spawnSync([process.execPath, '-e', `const { addNotice } = await import('file:///${notices}'); addNotice({ kind: 'road', title: 'Tomorrow: the visa form', detail: 'Applications · by Nov 6' })`], { env });
    expect(added.exitCode).toBe(0);
    const first = await run(['tell', 'app']);
    expect(first.items).toEqual([{ kind: 'notice', id: expect.any(String), title: 'Tomorrow: the visa form', body: 'Applications · by Nov 6', open: 'golaam' }]);
    expect(await run(['told', 'app'], { items: first.items.map(({ kind, id }) => ({ kind, id })) })).toEqual({ ok: true, told: 1 });
    expect(await run(['tell', 'app'])).toEqual({ ok: true, items: [] });
  }, 60_000);

  test('an empty home is nothing going, not an error', async () => {
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env: { ...process.env, GOLAAM_CONFIG_DIR: home } });
    expect(await run(['today'])).toEqual({ ok: true, items: [], counts: { working: 0, needsYou: 0 }, notices: [], coming: [], last: [], heartbeat: null });
    expect(await run(['stop', 't_nothing_000000'])).toMatchObject({ ok: false });
  }, 30_000);

  test('the heartbeat is off until turned on, and its list is kept', async () => {
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env: { ...process.env, GOLAAM_CONFIG_DIR: home } });
    expect(await run(['scheduled'])).toMatchObject({ ok: true, items: [], runMode: 'open', heartbeat: { enabled: false, everyMinutes: 180, checklist: expect.stringContaining('- Replies to me, and anything about what I track') } });
    expect(await run(['heartbeat'], { enabled: false, everyMinutes: 30, activeHours: { start: '09:00', end: '18:00' }, checklist: '- Anything urgent in my inbox?' })).toMatchObject({ ok: true });
    expect(await run(['scheduled'])).toMatchObject({ heartbeat: { enabled: false, everyMinutes: 30, activeHours: { start: '09:00', end: '18:00' }, checklist: '- Anything urgent in my inbox?\n' } });
    expect(await run(['notices'])).toEqual({ ok: true, items: [] });
  }, 30_000);

  test('the look\'s doorways, for real: no mailbox yet, a bad one refused, nothing to undo', async () => {
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env: { ...process.env, GOLAAM_CONFIG_DIR: home } });
    // Board "Mail at the desk": the state says where it sends too (none without a mailbox).
    expect(await run(['mail'], { action: 'state' })).toEqual({ ok: true, account: null, passwordSet: false, sending: null });
    expect(await run(['mail'], { action: 'save', address: 'not an address', password: 'x' })).toEqual({ ok: false, error: 'That does not look like an email address.' });
    // The usual servers for an address being typed: reading and sending.
    expect(await run(['mail'], { action: 'preset', address: 'ana@gmail.com' })).toEqual({ ok: true, preset: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true } });
    expect(await run(['undo'], { id: 'n_nothing_000000' })).toEqual({ ok: false, error: 'There is nothing to undo.' });
    // A run's change (board 5.1): no such task, said plainly.
    expect(await run(['trail-undo'], { taskId: 't_nothing_000000', n: 1 })).toEqual({ ok: false, error: 'No such task.' });
  }, 30_000);

  test('a phone chat deleted in Chats: the card says so, and Remove takes it from the card too (board 27 A)', async () => {
    const env = { ...process.env, GOLAAM_CONFIG_DIR: home };
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env });
    // Two phone chats as their turns' folders; only "kept" still has its chat on disk.
    const turn = (id, thread, session, ended) => {
      const dir = path.join(home, 'activity', 'tasks', id);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id, title: 'Telegram: Hello?', prompt: 'Hello?', cwd: home, created: ended - 1000, runsOn: {}, origin: { channel: 'telegram' }, conversation: { channel: 'telegram', thread } }));
      writeFileSync(path.join(dir, 'session'), session);
      writeFileSync(path.join(dir, 'result.md'), 'Hi!');
      writeFileSync(path.join(dir, 'status'), 'done');
      utimesSync(path.join(dir, 'status'), ended / 1000, ended / 1000);
    };
    const now = Date.now();
    turn('t_card27a_000001', 'c_kept27', 'sess-kept27', now - 60_000);
    turn('t_card27b_000002', 'c_gone27', 'sess-gone27', now - 120_000);
    // golaam-next: a chat is a row in OpenCode's database (src/utils/transcriptView.ts),
    // here a throwaway one holding only the kept chat.
    const dbDir = path.join(home, 'opencode', 'data', 'opencode');
    mkdirSync(dbDir, { recursive: true });
    const { Database } = await import('bun:sqlite');
    const db = new Database(path.join(dbDir, 'opencode-local.db'));
    db.run('CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY)');
    db.query('INSERT OR IGNORE INTO session (id) VALUES (?)').run('sess-kept27');
    db.close();

    const before = await run(['today']);
    expect(before.last.map(l => [l.id, l.chatGone ?? false])).toEqual([['c_kept27', false], ['c_gone27', true]]);
    expect(await run(['forget-chat', 'c_gone27'])).toEqual({ ok: true });
    expect((await run(['today'])).last.map(l => l.id)).toEqual(['c_kept27']);
    // A chat still there cannot be removed from here.
    expect(await run(['forget-chat', 'c_kept27'])).toMatchObject({ ok: false });
  }, 30_000);

  test('Telegram starts not connected, and a bad token is refused before Telegram is asked', async () => {
    const run = createActivityRunner({ script: activityScript(webUi), cwd: path.join(webUi, '..'), env: { ...process.env, GOLAAM_CONFIG_DIR: home, TELEGRAM_BOT_TOKEN: '' } });
    expect(await run(['telegram'], { action: 'status' })).toMatchObject({ ok: true, status: { sends: { new: true, needsYou: true, finished: true, chat: true } } });
    expect(await run(['telegram'], { action: 'connect', token: 'nonsense' })).toMatchObject({ ok: false, error: expect.stringMatching(/bot token/) });
  }, 30_000);
});
