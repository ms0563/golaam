// ─────────────────────────────────────────────────────────────────────────────
// A background worker's own OpenCode, set up as the chats have it
// ─────────────────────────────────────────────────────────────────────────────
// For the workers that outlive the page (task-run.mjs, research-run.mjs). The
// SAME engine module the chats use (routes/opencode.mjs, set up by
// routes/engine-config.mjs: Golaam's plugins and skills, the Plugins services,
// Claude on the plan, ChatGPT Web). Claude on the plan asks its questions
// over HTTP, so the worker answers them on a small server of its own
// (routes/claude-plan.mjs, the server's own routes over this OpenCode).
// ─────────────────────────────────────────────────────────────────────────────
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const { createOpenCode } = await import('./routes/opencode.mjs');
const { engineConfig } = await import('./routes/engine-config.mjs');
const { createClaudeLimits, createClaudePlanRoutes, createClaudePlanStore } = await import('./routes/claude-plan.mjs');
const { createServices } = await import('./routes/services.mjs');
const { createKeyStore } = await import('../keys/store.mjs');
const { memoryFor, runMemoryTool } = await import('../plugins/memory.mjs');

const readJson = req => new Promise((resolve, reject) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); } });
  req.on('error', reject);
});

/** What a worker runs on (routes/last-model.mjs runsOnFor; the research list names it too). */
export { runsOnFor } from './routes/last-model.mjs';

/**
 * Start the worker's OpenCode and its small server.
 *   directory()   the folder a Plugins service's sign-in is asked for
 *   env           what OpenCode starts with
 *   ask           (chatId, card) -> an answer, for what a chat would ask
 *   claudeRoutes  extra options for the Claude-on-the-plan routes
 * Returns { engine, close() }.
 */
export async function startWorkerEngine({ repoRoot, home, env, directory, ask, onTurnStart, log, claudeRoutes: extra = {} }) {
  const token = randomBytes(16).toString('hex');
  let routes = null;
  const local = createServer(async (req, res) => {
    if (req.headers['x-golaam-token'] !== token || !routes) { res.writeHead(403); res.end(); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (!(await routes.handle(req, res, url).catch(() => false))) { res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => local.listen(0, '127.0.0.1', resolve));
  const port = local.address().port;

  // golaam-next's saved keys, where they are not set already: this process's
  // (its own tools read them) and OpenCode's (`env`, made before this).
  const keyStore = createKeyStore({ home });
  keyStore.applySync(process.env);
  keyStore.applySync(env);
  const claudePlanStore = createClaudePlanStore({ configHome: home });
  // The Plugins list only: its sign-ins live in OpenCode's own folder.
  const services = createServices({ home, keyStore, engine: { request: async () => ({}), onEvent() {}, restart: async () => {} }, directory });
  const engine = createOpenCode({
    repoRoot,
    env,
    log,
    ask,
    onTurnStart,
    ...engineConfig({
      repoRoot,
      home,
      url: () => `http://127.0.0.1:${port}`,
      token,
      services,
      claudePlanStore,
      chatgptState: async () => (await import('../src/services/chatgptWeb/models.ts')).chatGptWebState(),
      localModels: async () => (await import('./routes/ollama.mjs')).ollamaModels(),
    }),
  });
  routes = createClaudePlanRoutes({
    engine,
    store: claudePlanStore,
    memory: memoryFor(home),
    runMemoryTool,
    limits: createClaudeLimits({ configHome: home }),
    ...extra,
    readJson,
  });
  return {
    engine,
    close() {
      engine.stop();
      local.close();
    },
  };
}
