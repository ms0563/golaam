import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createGolaamCommandRoutes, GOLAAM_MENU } from './golaam-commands.mjs';

// A fake spawn: nothing runs; each call says what it was asked.
function setup() {
  const calls = [];
  let forgotten = 0;
  const spawn = (cmd, args) => {
    calls.push(args.slice(2));
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    setTimeout(() => { child.stdout.emit('data', JSON.stringify({ ok: true, text: `ran ${args.slice(2).join(' ')}` })); child.emit('close', 0); }, 0);
    return child;
  };
  const routes = createGolaamCommandRoutes({ dirname: 'C:/g/web-ui', readJson: async req => req.body, spawn, forgetSetup: () => { forgotten++; } });
  const post = async (body, pathname = '/api/golaam-command', method = 'POST') => {
    const res = { status: 0, json: null, writeHead(s) { this.status = s; }, end(b) { this.json = JSON.parse(b); } };
    const handled = await routes.handle({ method, body }, res, new URL(`http://x${pathname}`));
    return { handled, ...res };
  };
  return { post, calls, forgotten: () => forgotten };
}

describe('/setup-golaam and /update-golaam, from the page', () => {
  test('each runs golaam-cli.mjs and answers with its text', async () => {
    const { post, calls } = setup();
    expect((await post({ command: 'setup-golaam' })).json).toEqual({ ok: true, text: 'ran setup-golaam' });
    expect((await post({ command: 'update-golaam', arguments: '' })).json.text).toBe('ran update-golaam');
    expect(calls).toEqual([['setup-golaam'], ['update-golaam']]);
  });

  test('only "--yes" (or yes, -y) travels on to an update; nothing else typed reaches the command line', async () => {
    const { post, calls, forgotten } = setup();
    await post({ command: 'update-golaam', arguments: 'yes please' });
    await post({ command: 'update-golaam', arguments: '--yes; rm -rf /' });
    await post({ command: 'update-golaam', arguments: 'now && del' });
    // A word on its own: '--yes;' glued to more text is not a yes.
    expect(calls).toEqual([['update-golaam', '--yes'], ['update-golaam'], ['update-golaam']]);
    // What the setup checks said may have changed.
    expect(forgotten()).toBe(3);
  });

  test('anything else is refused, and other paths are not its business', async () => {
    const { post, calls } = setup();
    const refused = await post({ command: 'studio' });
    expect(refused.status).toBe(400);
    expect((await post({}, '/api/other')).handled).toBe(false);
    expect((await post({ command: 'setup-golaam' }, '/api/golaam-command', 'GET')).handled).toBe(false);
    expect(calls).toHaveLength(0);
  });

  test('the "/" menu lists them, /research, and the page commands of Batches 1 and 2', () => {
    expect(GOLAAM_MENU.map(c => c.name)).toEqual(['setup-golaam', 'update-golaam', 'research', 'context', 'btw', 'stats', 'tag', 'insights', 'files', 'keybindings', 'color']);
  });
});

// Board E "Ready means it answers": /setup-golaam asks each account and key first, then reports.
test('/setup-golaam checks the connections first (the one picked, if named); /update-golaam does not', async () => {
  const order = [];
  const spawn = (cmd, args) => {
    order.push(`run ${args.slice(2)[0]}`);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.kill = () => {};
    setTimeout(() => { child.stdout.emit('data', JSON.stringify({ ok: true, text: 'x' })); child.emit('close', 0); }, 0);
    return child;
  };
  const routes = createGolaamCommandRoutes({ dirname: 'C:/g', readJson: async req => req.body, spawn, checkConnections: async picked => { order.push(`check ${picked}`); } });
  const post = body => routes.handle({ method: 'POST', body }, { writeHead() {}, end() {} }, new URL('http://x/api/golaam-command'));
  await post({ command: 'setup-golaam', provider: 'nvidia' });
  await post({ command: 'update-golaam' });
  expect(order).toEqual(['check nvidia', 'run setup-golaam', 'run update-golaam']);
});
