// ─────────────────────────────────────────────────────────────────────────────
// Workspaces: the folders Golaam-Web chats work in.
// ─────────────────────────────────────────────────────────────────────────────
// Installing Golaam and working with Golaam are different things. Every web
// chat used to run inside the checkout itself: its tools started in Golaam's
// source, every turn was told Golaam's own git status, and its project memory
// was always "Golaam-Code" — so a user editing Golaam with Golaam, or anyone who
// cloned it and just wanted an assistant, had their work mixed into the
// install. OpenClaw keeps a workspace apart from its install for the same
// reason, and OpenMuse a data folder plus /workspace.
//
// A new chat now starts in a workspace: by default one folder of Golaam's own
// (~/Golaam), or any folder the user added to this list. The terminal is not
// involved: it works in the folder it was started in, as it always has.
//
// The browser never names a folder to start a process in. It sends a workspace
// ID and the server resolves it from this list, the same rule the history
// panel follows for resuming a chat. Adding a folder to the list is its own
// deliberate request, checked here: absolute, existing, a directory.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEFAULT_WORKSPACE_ID = 'golaam';

/**
 * Where the default workspace lives. ~/Golaam: a visible folder in the user's
 * home, where they can find what Golaam made for them. A server run against a
 * throwaway home (GOLAAM_CONFIG_DIR) keeps its workspace inside that home, so a
 * test never creates ~/Golaam on the machine it runs on.
 */
export function defaultWorkspaceDir(env = process.env) {
  if (env.GOLAAM_WORKSPACE_DIR) return path.resolve(env.GOLAAM_WORKSPACE_DIR);
  if (env.GOLAAM_CONFIG_DIR) return path.join(path.resolve(env.GOLAAM_CONFIG_DIR), 'workspace');
  return path.join(os.homedir(), 'Golaam');
}

function sameFolder(a, b) {
  const norm = p => {
    const resolved = path.resolve(p);
    return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
  };
  return norm(a) === norm(b);
}

function idFor(folder, taken) {
  const base = path.basename(folder).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'folder';
  let id = base === DEFAULT_WORKSPACE_ID ? `${base}-2` : base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * @param {{ configHome: string, defaultDir?: string, now?: () => number }} options
 */
export function createWorkspaceStore({ configHome, defaultDir = defaultWorkspaceDir(), now = Date.now }) {
  const file = path.join(configHome, 'workspaces.json');

  function read() {
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(parsed.workspaces) ? parsed.workspaces.filter(w => w && typeof w.id === 'string' && typeof w.path === 'string') : [];
    } catch {
      return [];
    }
  }
  function write(list) {
    fs.mkdirSync(configHome, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ workspaces: list }, null, 2));
    fs.renameSync(tmp, file);
  }

  // Where the default workspace really is. ~/Golaam, unless something that is
  // not a folder already has that name: a file called "golaam" in someone's
  // home (Windows names ignore case) made every chat fail to start. That file
  // is theirs, so it is left alone, and the workspace goes inside Golaam's own
  // home instead, where nothing of the user's can be in the way. The chip
  // shows the path, so the move is never hidden.
  const fallbackDir = path.join(configHome, 'workspace');
  let warned = false;
  function defaultPath() {
    let blocked = false;
    try { blocked = !fs.statSync(defaultDir).isDirectory(); } catch { /* not there yet: it will be made */ }
    if (!blocked) return defaultDir;
    if (!warned) {
      warned = true;
      console.warn(`golaam-web: ${defaultDir} is a file, not a folder, so chats work in ${fallbackDir} instead. Rename or remove that file to use ${defaultDir}.`);
    }
    return fallbackDir;
  }
  const defaultEntry = () => ({ id: DEFAULT_WORKSPACE_ID, name: 'Golaam', path: defaultPath(), isDefault: true });

  /** Every workspace, the default first, then the most recently used. */
  function list() {
    const added = read()
      .filter(w => w.id !== DEFAULT_WORKSPACE_ID)
      .sort((a, b) => (b.lastUsed ?? 0) - (a.lastUsed ?? 0))
      .map(w => ({ ...w, exists: isDirectory(w.path) }));
    return [{ ...defaultEntry(), exists: true }, ...added];
  }

  function isDirectory(p) {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
  }

  /**
   * The folder a workspace ID names, ready to start a process in. The default
   * workspace is made on first use; an added folder that has since gone is
   * refused rather than silently swapped for another.
   */
  function resolve(id) {
    if (!id || id === DEFAULT_WORKSPACE_ID) {
      const entry = defaultEntry();
      try {
        fs.mkdirSync(entry.path, { recursive: true });
      } catch (error) {
        console.warn(`golaam-web: the default workspace ${entry.path} could not be made: ${error.message}`);
        return null;
      }
      return entry;
    }
    const found = read().find(w => w.id === id);
    if (!found) return null;
    if (!isDirectory(found.path)) return null;
    return found;
  }

  /**
   * Add a folder the user chose. Returns the entry, or { error }. `name`, when
   * given, is what a NEW entry is called (a Studio project's own name, "Studio"
   * for Studio's folder); otherwise, and for one already listed, its folder's.
   */
  function add(rawPath, name) {
    if (typeof rawPath !== 'string' || !rawPath.trim()) return { error: 'Choose a folder.' };
    const trimmed = rawPath.trim().replace(/^["']|["']$/g, '');
    const expanded = trimmed === '~' || trimmed.startsWith('~/') || trimmed.startsWith('~\\')
      ? path.join(os.homedir(), trimmed.slice(1))
      : trimmed;
    if (!path.isAbsolute(expanded)) return { error: 'Give the full path of the folder, starting from the drive or /.' };
    const folder = path.resolve(expanded);
    if (!isDirectory(folder)) return { error: `There is no folder at ${folder}.` };
    if (sameFolder(folder, defaultPath())) return touch(DEFAULT_WORKSPACE_ID) ?? defaultEntry();
    const all = read();
    const existing = all.find(w => sameFolder(w.path, folder));
    if (existing) return touch(existing.id);
    const entry = { id: idFor(folder, new Set(all.map(w => w.id))), name: (typeof name === 'string' && name.trim() ? name.trim().slice(0, 120) : '') || path.basename(folder) || folder, path: folder, lastUsed: now() };
    write([...all, entry]);
    return entry;
  }

  /** Mark a workspace used, so it rises in the list. */
  function touch(id) {
    if (id === DEFAULT_WORKSPACE_ID) return defaultEntry();
    const all = read();
    const found = all.find(w => w.id === id);
    if (!found) return null;
    found.lastUsed = now();
    write(all);
    return found;
  }

  /** Take a folder off the list. The folder itself is never touched. */
  function forget(id) {
    if (id === DEFAULT_WORKSPACE_ID) return false;
    const all = read();
    const next = all.filter(w => w.id !== id);
    if (next.length === all.length) return false;
    write(next);
    return true;
  }

  /** Every folder a picture may be shown from because a chat worked there. */
  function roots() {
    return list().filter(w => w.exists).map(w => path.resolve(w.path));
  }

  return { list, resolve, add, touch, forget, roots, defaultDir: defaultPath };
}

/**
 * @param {{ store: ReturnType<typeof createWorkspaceStore>, readJson: (req: import('node:http').IncomingMessage) => Promise<any> }} deps
 */
/** Whether a request came from this computer: only then is a window opened on its screen. */
function fromThisComputer(req) {
  const address = req.socket?.remoteAddress ?? '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

export function createWorkspaceRoutes({ store, readJson, pickFolder, home = os.homedir() }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/workspaces')) return false;
    if (req.method === 'GET' && url.pathname === '/api/workspaces') {
      // home, so the page can write C:\Users\name\Golaam as ~/Golaam.
      json(res, 200, { ok: true, workspaces: store.list(), home });
      return true;
    }
    // "Choose a folder…": the system's own folder window, opened by the server
    // because a web page is never told where a folder is. Only for a page on
    // this computer: opened from a phone, the window would appear on a screen
    // nobody is looking at, so the page is told to ask for a path instead.
    // Opening the menu warms the folder window, so it is ready by the click.
    if (req.method === 'POST' && url.pathname === '/api/workspaces/pick/warm') {
      if (pickFolder?.prewarm && fromThisComputer(req)) pickFolder.prewarm();
      json(res, 200, { ok: true });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/workspaces/pick') {
      if (!pickFolder || !fromThisComputer(req)) {
        json(res, 200, { ok: false, unavailable: true, error: 'The folder window opens only on the computer Golaam runs on. Paste the folder\'s path instead.' });
        return true;
      }
      const picked = await pickFolder();
      if (picked.busy) { json(res, 200, { ok: false, busy: true, error: 'A folder window is already open. Look for it on the taskbar.' }); return true; }
      if (picked.cancelled) { json(res, 200, { ok: false, cancelled: true }); return true; }
      if (!picked.path) { json(res, 200, { ok: false, unavailable: true, error: picked.unavailable || 'The folder window did not open.' }); return true; }
      const added = store.add(picked.path);
      json(res, added.error ? 400 : 200, added.error ? { ok: false, error: added.error } : { ok: true, workspace: added, workspaces: store.list(), home });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/workspaces') {
      let body;
      try { body = await readJson(req); } catch { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const added = store.add(body?.path, body?.name);
      json(res, added.error ? 400 : 200, added.error ? { ok: false, error: added.error } : { ok: true, workspace: added, workspaces: store.list(), home });
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/workspaces/forget') {
      let body;
      try { body = await readJson(req); } catch { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const removed = store.forget(String(body?.id ?? ''));
      json(res, removed ? 200 : 404, removed ? { ok: true, workspaces: store.list() } : { ok: false, error: 'No such workspace.' });
      return true;
    }
    return false;
  }
  return { handle };
}
