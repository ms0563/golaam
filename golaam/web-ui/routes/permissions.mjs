// ─────────────────────────────────────────────────────────────────────────────
// Your rules: kept in <home>/permissions.json, one list for both screens
// (board "Batch 3, drawn", C; C1a)
// ─────────────────────────────────────────────────────────────────────────────
//   GET  /api/permissions                         → { ok, rules: [{kind, pattern, action, what, shown}] }
//   POST /api/permissions { kind, pattern, action } adds one (own-rules.mjs cleanRule)
//   POST /api/permissions/remove { kind, pattern, action }
// The engine reads them on every ask (routes/opencode.mjs ownRules) and adds
// "Always allow" answers here (onAlwaysAllow). One rule per kind and pattern:
// a "never" for the same thing replaces an "always", and the other way round.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanRule, ruleWords } from './own-rules.mjs';

const FILE = 'permissions.json';
const same = (a, b) => a.kind === b.kind && a.pattern === b.pattern;

export function createPermissionsStore({ home, userHome = os.homedir() }) {
  const file = path.join(home, FILE);
  let kept = null;
  let keptAt = -1;
  function rules() {
    const at = fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (kept && at === keptAt) return kept;
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8')).rules;
      kept = (Array.isArray(list) ? list : []).filter(r => r && typeof r.kind === 'string' && typeof r.pattern === 'string' && ['allow', 'deny'].includes(r.action));
    } catch {
      kept = [];
    }
    keptAt = at;
    return kept;
  }
  function save(list) {
    fs.mkdirSync(home, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ rules: list }, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    kept = list;
    keptAt = fs.statSync(file).mtimeMs;
  }
  return {
    rules,
    /** Adds rules already exact (an "Always allow"); a rule for the same thing is replaced. */
    add(list) {
      const next = rules().filter(r => !list.some(n => same(r, n)));
      save([...next, ...list.map(({ kind, pattern, action }) => ({ kind, pattern, action }))]);
    },
    remove(rule) {
      save(rules().filter(r => !(same(r, rule) && r.action === rule.action)));
    },
    words: rule => ({ ...rule, ...ruleWords(rule, userHome) }),
    clean: rule => cleanRule(rule, userHome),
  };
}

const WHY = {
  bash: 'Type the command, like npm test.',
  webfetch: 'Type a website, like en.wikipedia.org.',
  folder: 'Type a whole folder, like C:\\Users\\you\\Documents or ~/Documents.',
};

export function createPermissionsRoutes({ store, readJson, onChange = () => {} }) {
  return {
    async handle(req, res, url) {
      const list = url.pathname === '/api/permissions';
      const removing = url.pathname === '/api/permissions/remove';
      if (!(list && ['GET', 'POST'].includes(req.method)) && !(removing && req.method === 'POST')) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      try {
        if (req.method === 'POST') {
          const body = await readJson(req).catch(() => ({}));
          const rule = removing ? body : store.clean(body);
          if (!rule || typeof rule.kind !== 'string' || typeof rule.pattern !== 'string') {
            const kind = String(body?.kind ?? '');
            return json(400, { ok: false, error: WHY[kind] ?? (['edit', 'read', 'external_directory'].includes(kind) ? WHY.folder : 'Pick what kind of step, and always or never.') });
          }
          if (removing) store.remove(rule);
          else store.add([rule]);
          onChange();
        }
        return json(200, { ok: true, rules: store.rules().map(store.words) });
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not keep your rules: ${err?.message ?? err}` });
      }
    },
  };
}
