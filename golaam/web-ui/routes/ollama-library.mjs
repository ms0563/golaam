// ─────────────────────────────────────────────────────────────────────────────
// Ollama's library: every model a person can install, and each size's download
// ─────────────────────────────────────────────────────────────────────────────
// For Models for this computer (board "Golaam board: models for this computer", 2026-12-16, D2 A): the
// list Odysseus takes from Hugging Face (its Cookbook), Golaam takes from Ollama's own library, since
// Golaam runs local models through Ollama. Measured 2026-12-16: https://ollama.com/library lists all
// 275 models on one page (name, description, what each can do: tools 116, vision, thinking, embedding,
// cloud; its sizes; pulls; when updated), and /library/<name>/tags each version's download and memory
// ("4.9GB", "128K context window"). Its robots.txt allows /library. Ollama has no API for this list.
//
// A copy ships with Golaam (ollama-library.json, made by golaam/scripts/ollama-library.mjs), so the
// screen works offline and is never blank; refreshLibrary() keeps a newer one in Golaam's home, at most
// once a day, fetching a model's versions again only when the list says it changed.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIBRARY_URL = 'https://ollama.com/library';
export const SHIPPED_LIBRARY = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ollama-library.json');
const CAPABILITIES = new Set(['tools', 'vision', 'thinking', 'embedding', 'cloud', 'audio']);
const DAY_MS = 24 * 60 * 60 * 1000;

const unescape = text => text
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
const plain = html => unescape(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** "121.9M" → 121900000, "93" → 93; null when it is not a count. */
export function countOf(text) {
  const m = /^([\d.]+)\s*([KMB]?)$/i.exec(String(text ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[2].toUpperCase()] ?? 1);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** "4.9GB" → bytes (decimal, as Ollama's page counts); null otherwise. */
export function bytesOf(text) {
  const m = /([\d.]+)\s*(KB|MB|GB|TB)\b/i.exec(String(text ?? ''));
  if (!m) return null;
  return Math.round(Number(m[1]) * { KB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12 }[m[2].toUpperCase()]);
}

/** "128K" → 131072, "1M" → 1048576; null otherwise. */
export function contextOf(text) {
  const m = /^([\d.]+)\s*([KM])$/i.exec(String(text ?? '').trim());
  return m ? Math.round(Number(m[1]) * (m[2].toUpperCase() === 'K' ? 1024 : 1024 ** 2)) : null;
}

/** The library page (https://ollama.com/library) → one entry per model. */
export function parseLibrary(html) {
  const models = [];
  for (const item of String(html ?? '').split(/<li\b/).slice(1)) {
    const name = /<a href="\/library\/([^"/:]+)"/.exec(item)?.[1];
    if (!name) continue;
    const description = plain(/<p class="[^"]*break-words[^"]*">([\s\S]*?)<\/p>/.exec(item)?.[1] ?? '');
    const chips = [...item.matchAll(/<span\s+class="inline-flex items-center rounded-md[^"]*">([^<]+)<\/span>/g)].map(m => plain(m[1]).toLowerCase());
    const counts = [...item.matchAll(/<span\s*>([\d.]+[KMB]?)<\/span>\s*<span class="hidden sm:flex">&nbsp;(Pulls|Tags)<\/span>/g)];
    const updated = /title="([^"]+UTC)"/.exec(item)?.[1] ?? null;
    models.push({
      name,
      description,
      capabilities: chips.filter(c => CAPABILITIES.has(c)),
      sizes: chips.filter(c => !CAPABILITIES.has(c)),
      pulls: countOf(counts.find(c => c[2] === 'Pulls')?.[1]) ?? 0,
      updated,
    });
  }
  return models;
}

/** A model's versions page (/library/<name>/tags) → { tag, bytes, context, inputs } for each version. */
export function parseTags(html, name) {
  const versions = [];
  const seen = new Set();
  const prefix = `/library/${name}:`;
  for (const part of String(html ?? '').split('<a href="').slice(1)) {
    if (!part.startsWith(prefix)) continue;
    const tag = part.slice(prefix.length, part.indexOf('"'));
    if (!tag || seen.has(tag) || !/md:hidden/.test(part.slice(0, 200))) continue;
    const text = plain(part.slice(0, part.indexOf('</a>')));
    const bytes = bytesOf(text);
    if (!bytes) continue;
    seen.add(tag);
    const context = contextOf(/([\d.]+\s*[KM])\s+context window/i.exec(text)?.[1]);
    const inputs = (/(Text(?:,\s*\w+)*) input/i.exec(text)?.[1] ?? 'Text').split(/,\s*/).map(s => s.toLowerCase());
    versions.push({ tag, bytes, context, inputs });
  }
  return versions;
}

/** The versions a person picks between: one per size the list names (8b, 70b…), else the latest; never a cloud one. */
export function mainVersions(model, versions) {
  const local = versions.filter(v => !/cloud/i.test(v.tag));
  const named = model.sizes.map(size => local.find(v => v.tag === size)).filter(Boolean);
  if (named.length) return named;
  const latest = local.find(v => v.tag === 'latest');
  return latest ? [latest] : local.slice(0, 1);
}

async function fetchText(url, fetchImpl) {
  const res = await fetchImpl(url, { headers: { 'user-agent': 'golaam' }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.text();
}

/**
 * The library afresh: the list, then each model's versions (4 at a time). A model whose `updated` is the
 * same as in `known` keeps its known versions (no fetch). A model whose versions cannot be read is kept
 * without them (its row then has no size and says so).
 */
export async function buildLibrary({ fetchImpl = fetch, known = null, now = Date.now() } = {}) {
  const list = parseLibrary(await fetchText(LIBRARY_URL, fetchImpl));
  if (list.length < 20) throw new Error(`Ollama's library page listed only ${list.length} models`);
  const before = new Map((known?.models ?? []).map(m => [m.name, m]));
  const out = new Array(list.length);
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const i = next++;
      const model = list[i];
      const old = before.get(model.name);
      if (old && old.updated === model.updated && old.versions?.length) { out[i] = { ...model, versions: old.versions }; continue; }
      if (model.capabilities.includes('cloud') && !model.sizes.length) { out[i] = { ...model, versions: [] }; continue; }
      try {
        out[i] = { ...model, versions: mainVersions(model, parseTags(await fetchText(`${LIBRARY_URL}/${model.name}/tags`, fetchImpl), model.name)) };
      } catch {
        out[i] = { ...model, versions: old?.versions ?? [] };
      }
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return { at: new Date(now).toISOString(), models: out };
}

function readLibraryFile(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(data?.models) ? data : null;
  } catch {
    return null;
  }
}

/** The newest copy: the one in Golaam's home when newer than the one shipped, else the shipped one. */
export function readLibrary({ home, shipped = SHIPPED_LIBRARY } = {}) {
  const own = home ? readLibraryFile(path.join(home, 'ollama-library.json')) : null;
  const built = readLibraryFile(shipped);
  if (own && (!built || Date.parse(own.at) > Date.parse(built.at))) return own;
  return built ?? { at: null, models: [] };
}

/**
 * A newer copy into Golaam's home, when the one in use is a day old or more (only one refresh at a time).
 * Returns the copy in use after it; never throws (offline: the old copy stays).
 */
let refreshing = null;
export function refreshLibrary({ home, fetchImpl = fetch, shipped = SHIPPED_LIBRARY, now = () => Date.now() } = {}) {
  const current = readLibrary({ home, shipped });
  if (current.at && now() - Date.parse(current.at) < DAY_MS) return Promise.resolve(current);
  refreshing ??= buildLibrary({ fetchImpl, known: current, now: now() })
    .then(fresh => {
      fs.mkdirSync(home, { recursive: true });
      const file = path.join(home, 'ollama-library.json');
      fs.writeFileSync(`${file}.tmp`, JSON.stringify(fresh));
      fs.renameSync(`${file}.tmp`, file);
      return fresh;
    })
    .catch(() => current)
    .finally(() => { refreshing = null; });
  return refreshing;
}
