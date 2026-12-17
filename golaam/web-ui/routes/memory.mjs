// ─────────────────────────────────────────────────────────────────────────────
// Settings → Memory: what Golaam remembers, read and changed from the page.
// ─────────────────────────────────────────────────────────────────────────────
// The same things every chat starts with:
//   - About you: <golaam-next home>/memory/USER.md, every chat, folder, model.
//   - How you like things done: <golaam-next home>/skills (board 5.4), kept from chats.
//   - Your instructions: <golaam-next home>/GOLAAM.md, written by the user.
//   - A workspace's notes: <golaam-next home>/memory/work/<folder>.md.
//
// The work is done by golaam/memory/store.mjs, the same store the chats'
// memory tool uses (golaam/plugins/memory.mjs), so the page and the chats can
// never read one file two ways. The folder comes from the workspace list by
// ID, never from the page, the same rule a chat follows.
//
// One request at a time: each is a read-modify-write of a small file, and two
// quick clicks in the page must not race each other into losing a line.
// ─────────────────────────────────────────────────────────────────────────────

/** What the page may ask for, and the fields each passes on. Nothing else reaches the CLI. */
const OPS = {
  list: [],
  remember: ['text'],
  edit: ['fact', 'text'],
  forget: ['fact'],
  rememberNote: ['text'],
  forgetNote: ['line'],
  saveInstructions: ['text'],
  // How you like things done (board 5.4): a skill named by its folder, never a path.
  changeSkill: ['name', 'when', 'text'],
  forgetSkill: ['name'],
};

/**
 * Answers one request from golaam-next's memory store (golaam/memory/store.mjs),
 * for a folder, in the answer shape the page has always read.
 * @param {{ store: ReturnType<typeof import('../../memory/store.mjs').createMemoryStore> }} options
 */
export function createMemoryRunner({ store }) {
  let queue = Promise.resolve();
  async function once(folder, request) {
    try {
      let change = null;
      switch (request.op) {
        case 'list': break;
        case 'remember': change = await store.remember({ about: 'user', text: request.text, source: 'settings' }); break;
        case 'edit': change = await store.editFact(request.fact, request.text); break;
        case 'forget': change = await store.forgetFact(request.fact); break;
        case 'rememberNote': change = await store.remember({ about: 'folder', folder, text: request.text, source: 'settings' }); break;
        case 'forgetNote': change = await store.forgetNote(request.line, folder); break;
        case 'saveInstructions': change = await store.saveInstructions(request.text); break;
        case 'changeSkill': change = await store.changeSkill(request.name, { when: request.when, text: request.text }); break;
        case 'forgetSkill': change = await store.forgetSkill(request.name); break;
        default: return { ok: false, error: `Unknown request: ${request.op}` };
      }
      const { about, ways, instructions, work } = await store.list(folder);
      return { ok: true, change, enabled: true, about, ways, instructions, work: { path: work.path, notes: work.notes } };
    } catch (error) {
      return { ok: false, error: `Memory could not be read: ${error?.message ?? error}` };
    }
  }
  return function runMemory(folder, request) {
    const run = queue.then(() => once(folder, request));
    queue = run.catch(() => {});
    return run;
  };
}

/**
 * @param {{ runMemory: (cwd: string, request: object) => Promise<object>,
 *           resolveWorkspace: (id: string) => ({ path: string } | null),
 *           readJson: (req: import('node:http').IncomingMessage) => Promise<any> }} deps
 */
export function createMemoryRoutes({ runMemory, resolveWorkspace, readJson }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function answer(res, workspaceId, request) {
    let workspace = null;
    try { workspace = resolveWorkspace(typeof workspaceId === 'string' ? workspaceId : ''); } catch { /* answered below */ }
    if (!workspace) {
      json(res, 404, { ok: false, error: 'That folder is no longer available.' });
      return;
    }
    const result = await runMemory(workspace.path, request);
    json(res, result?.ok ? 200 : 500, result ?? { ok: false, error: 'Memory could not be read.' });
  }

  async function handle(req, res, url) {
    if (url.pathname !== '/api/memory') return false;
    if (req.method === 'GET') {
      await answer(res, url.searchParams.get('workspace') ?? '', { op: 'list' });
      return true;
    }
    if (req.method === 'POST') {
      let body;
      try { body = await readJson(req); } catch { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const fields = Object.hasOwn(OPS, body?.op) ? OPS[body.op] : null;
      if (!fields || body.op === 'list') {
        json(res, 400, { ok: false, error: 'Unknown memory change.' });
        return true;
      }
      const request = { op: body.op };
      for (const field of fields) request[field] = typeof body[field] === 'string' ? body[field] : '';
      await answer(res, body.workspace, request);
      return true;
    }
    return false;
  }
  return { handle };
}
