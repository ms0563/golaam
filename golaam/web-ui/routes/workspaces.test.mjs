import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createWorkspaceRoutes, createWorkspaceStore, DEFAULT_WORKSPACE_ID, defaultWorkspaceDir } from './workspaces.mjs';

let dir;
let store;
let clock;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'golaam-ws-'));
  clock = 1_000;
  store = createWorkspaceStore({ configHome: path.join(dir, 'home'), defaultDir: path.join(dir, 'Golaam'), now: () => clock });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const folder = name => {
  const p = path.join(dir, name);
  mkdirSync(p, { recursive: true });
  return p;
};

describe('the default workspace', () => {
  test('is listed first, and made the first time a chat uses it', () => {
    expect(store.list()[0]).toMatchObject({ id: DEFAULT_WORKSPACE_ID, name: 'Golaam', isDefault: true });
    expect(existsSync(path.join(dir, 'Golaam'))).toBe(false);
    expect(store.resolve(DEFAULT_WORKSPACE_ID).path).toBe(path.join(dir, 'Golaam'));
    expect(existsSync(path.join(dir, 'Golaam'))).toBe(true);
  });

  test('is what no ID, or an empty one, resolves to', () => {
    expect(store.resolve(undefined).id).toBe(DEFAULT_WORKSPACE_ID);
    expect(store.resolve('').id).toBe(DEFAULT_WORKSPACE_ID);
  });

  test('a server on a throwaway home keeps its workspace inside that home, never ~/Golaam', () => {
    const home = path.join(dir, 'throwaway');
    expect(defaultWorkspaceDir({ GOLAAM_CONFIG_DIR: home })).toBe(path.join(home, 'workspace'));
    expect(defaultWorkspaceDir({ GOLAAM_WORKSPACE_DIR: path.join(dir, 'pinned'), GOLAAM_CONFIG_DIR: home })).toBe(path.join(dir, 'pinned'));
    expect(defaultWorkspaceDir({})).toBe(path.join(os.homedir(), 'Golaam'));
  });
});

describe('adding a folder', () => {
  test('lists it by name, and resolves its ID to its path', () => {
    const code = folder('Golaam-Code');
    const added = store.add(code);
    expect(added).toMatchObject({ id: 'golaam-code', name: 'Golaam-Code', path: code });
    expect(store.resolve('golaam-code').path).toBe(code);
    expect(store.list().map(w => w.id)).toEqual([DEFAULT_WORKSPACE_ID, 'golaam-code']);
  });

  test('a new one may be given a name (a Studio project\'s own, "Studio"); one already listed keeps its own', () => {
    const project = folder('golaam-intro');
    expect(store.add(project, 'Golaam intro')).toMatchObject({ id: 'golaam-intro', name: 'Golaam intro', path: project });
    expect(store.add(project, 'Something else').name).toBe('Golaam intro');
    expect(store.add(folder('studio'), '  ').name).toBe('studio');
  });

  test('refuses a relative path, a missing folder and a file', () => {
    expect(store.add('projects/x').error).toContain('full path');
    expect(store.add(path.join(dir, 'nope')).error).toContain('no folder');
    expect(store.add('').error).toBeTruthy();
    expect(store.add(undefined).error).toBeTruthy();
  });

  test('the same folder twice is one entry, however it is written', () => {
    const code = folder('work');
    store.add(code);
    store.add(`${code}${path.sep}`);
    store.add(`"${code}"`);
    expect(store.list()).toHaveLength(2);
  });

  test('adding the default folder by path is the default, not a copy of it', () => {
    folder('Golaam');
    expect(store.add(path.join(dir, 'Golaam')).id).toBe(DEFAULT_WORKSPACE_ID);
    expect(store.list()).toHaveLength(1);
  });

  test('two folders with one name get two IDs', () => {
    store.add(folder('a/site'));
    store.add(folder('b/site'));
    expect(store.list().map(w => w.id)).toEqual([DEFAULT_WORKSPACE_ID, 'site', 'site-2']);
  });

  test('the most recently used comes first after the default', () => {
    store.add(folder('one'));
    clock = 2_000;
    store.add(folder('two'));
    clock = 3_000;
    store.touch('one');
    expect(store.list().map(w => w.id)).toEqual([DEFAULT_WORKSPACE_ID, 'one', 'two']);
  });
});

describe('resolving', () => {
  test('an unknown ID resolves to nothing: the browser cannot name a folder', () => {
    expect(store.resolve('C:\\Windows')).toBeNull();
    expect(store.resolve('../../etc')).toBeNull();
    expect(store.resolve('nope')).toBeNull();
  });

  test('a folder deleted since it was added resolves to nothing, not to another folder', () => {
    const gone = folder('gone');
    store.add(gone);
    rmSync(gone, { recursive: true });
    expect(store.resolve('gone')).toBeNull();
    expect(store.list().find(w => w.id === 'gone').exists).toBe(false);
  });
});

describe('forgetting', () => {
  test('takes the folder off the list and leaves the folder alone', () => {
    const keep = folder('keep');
    store.add(keep);
    expect(store.forget('keep')).toBe(true);
    expect(existsSync(keep)).toBe(true);
    expect(store.list()).toHaveLength(1);
  });

  test('the default workspace cannot be forgotten', () => {
    expect(store.forget(DEFAULT_WORKSPACE_ID)).toBe(false);
  });
});

describe('the routes', () => {
  const request = async (method, url, body) => {
    const routes = createWorkspaceRoutes({ store, readJson: async () => body ?? {} });
    const res = { status: 0, body: undefined, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    const handled = await routes.handle({ method }, res, new URL(`http://x${url}`));
    return { handled, ...res };
  };

  test('list, add and forget', async () => {
    expect((await request('GET', '/api/workspaces')).body.workspaces).toHaveLength(1);
    const code = folder('code');
    const added = await request('POST', '/api/workspaces', { path: code });
    expect(added.status).toBe(200);
    expect(added.body.workspace.path).toBe(code);
    expect((await request('POST', '/api/workspaces', { path: 'relative' })).status).toBe(400);
    expect((await request('POST', '/api/workspaces/forget', { id: 'code' })).status).toBe(200);
    expect((await request('POST', '/api/workspaces/forget', { id: 'code' })).status).toBe(404);
  });

  test('other paths are not theirs', async () => {
    expect((await request('GET', '/api/chat')).handled).toBe(false);
  });
});

describe('when something that is not a folder is already called Golaam', () => {
  // Found on a real machine: an empty file named "golaam" in the home folder
  // (Windows names ignore case). mkdir threw EEXIST, and every web chat and
  // every Memory read failed with it.
  let blocked;
  beforeEach(() => {
    writeFileSync(path.join(dir, 'Golaam'), '');
    // The store is made in the outer beforeEach, before the file existed; make it again.
    blocked = createWorkspaceStore({ configHome: path.join(dir, 'home'), defaultDir: path.join(dir, 'Golaam'), now: () => clock });
  });

  test("chats work in a folder inside Golaam's home instead, and never throw", () => {
    const resolved = blocked.resolve(DEFAULT_WORKSPACE_ID);
    expect(resolved.path).toBe(path.join(dir, 'home', 'workspace'));
    expect(statSync(resolved.path).isDirectory()).toBe(true);
    expect(blocked.list()[0].path).toBe(resolved.path);
  });

  test("the file is the user's, and is left exactly as it was", () => {
    blocked.resolve(DEFAULT_WORKSPACE_ID);
    expect(statSync(path.join(dir, 'Golaam')).isFile()).toBe(true);
    expect(readFileSync(path.join(dir, 'Golaam'), 'utf8')).toBe('');
  });
});

describe('"Choose a folder…"', () => {
  // The computer's own folder window, opened by the server. The window itself
  // was tried by hand on Windows (a real pick came back with its full path);
  // here a stand-in answers for it.
  const call = async (pickFolder, remoteAddress = '127.0.0.1') => {
    const routes = createWorkspaceRoutes({ store, readJson: async () => ({}), pickFolder, home: '/home/u' });
    const res = { status: 0, body: undefined, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    await routes.handle({ method: 'POST', socket: { remoteAddress } }, res, new URL('http://x/api/workspaces/pick'));
    return res;
  };

  test('a folder chosen in the window is added, and is the answer', async () => {
    const picked = folder('Picked Folder');
    const res = await call(async () => ({ path: picked }));
    expect(res.body).toMatchObject({ ok: true, workspace: { name: 'Picked Folder', path: picked }, home: '/home/u' });
    expect(store.list().map(w => w.path)).toContain(picked);
  });

  test('closing the window adds nothing and is not an error', async () => {
    const res = await call(async () => ({ cancelled: true }));
    expect(res.body).toEqual({ ok: false, cancelled: true });
    expect(store.list()).toHaveLength(1);
  });

  test('where no window can open, the page is told to ask for a path', async () => {
    const res = await call(async () => ({ unavailable: 'no zenity' }));
    expect(res.body).toMatchObject({ ok: false, unavailable: true });
  });

  test('a page on another device never opens a window on this screen', async () => {
    let opened = false;
    const res = await call(async () => { opened = true; return { cancelled: true }; }, '192.168.1.20');
    expect(opened).toBe(false);
    expect(res.body).toMatchObject({ ok: false, unavailable: true });
    expect((await call(async () => ({ cancelled: true }), '::1')).body.cancelled).toBe(true);
  });

  test('a second click while the window is open says where it is', async () => {
    const res = await call(async () => ({ busy: true }));
    expect(res.body.error).toContain('already open');
  });
});
