// ─────────────────────────────────────────────────────────────────────────────
// Models for this computer: what it can run, Ollama's library, installing and removing
// ─────────────────────────────────────────────────────────────────────────────
// Board "Golaam board: models for this computer" (2026-12-16, the user: "Yes, your picks"). One screen on
// the page (sections/local-models.mjs), reached from setup's On this computer, the model menu and Settings ›
// Accounts & models' Local models row. Ideas from Odysseus's Cookbook (its hardware chips, Rescan, Edit,
// the fit colours, a row's sizes, background downloads, Delete), in Golaam's words; the fit itself is
// routes/ollama.mjs localFit, the same that picks the model Golaam starts on.
//
//   GET  /api/local-models                   → { ok, computer, ollama, models, picks, installed, pulls, libraryAt }
//   POST /api/local-models/scan              → the same, after reading the computer again (Scan again)
//   POST /api/local-models/computer {gpuGb}  → the person's own card size (0: none; null: forget it)
//   POST /api/local-models/pull {model}      → starts a download through Ollama (/api/pull)
//   POST /api/local-models/cancel {model}    → stops it
//   POST /api/local-models/remove {model}    → Ollama forgets an installed model (/api/delete); the page asks first
//   GET  /api/local-models/pulls             → { ok, pulls } (the page asks each second while one runs)
// A model installed or removed restarts Golaam's engine (onModelsChanged), which reads Ollama's models as
// it starts (routes/ollama.mjs ollamaRow: "start Golaam again to offer them").
// ─────────────────────────────────────────────────────────────────────────────
import os from 'node:os';
import { forgetHardware, hardware as readComputer, setOwnComputer } from './hardware.mjs';
import { ollamaBase, ollamaDetails, ollamaSizes, localFit, numCtxFor, rankLocal, LOCAL_MIN_CONTEXT } from './ollama.mjs';
import { readLibrary, refreshLibrary } from './ollama-library.mjs';

const MIB = 1024 ** 2;

/**
 * Golaam's picks (board D5, A): small models tested on real Golaam work (tools, files, a reminder) on a
 * Windows laptop and a Mac. Only a tested one is shown under "Best for Golaam here"; `tested` says when.
 */
export const PICKS = [
  { model: 'qwen2.5:7b', tested: null, why: 'A good all-rounder; uses tools well.' },
  { model: 'llama3.1:8b', tested: null, why: 'A little cleverer, a little slower.' },
  { model: 'qwen3:8b', tested: null, why: 'Thinks before it answers.' },
  { model: 'llama3.2:3b', tested: null, why: 'Small and quick; simpler answers.' },
];

/** A size in GB for people: 6144 MB → "6", 5489 MB → "5.4". */
export function gbWords(mb) {
  const gb = mb / 1024;
  return gb >= 10 || Math.abs(gb - Math.round(gb)) < 0.05 ? String(Math.round(gb)) : gb.toFixed(1);
}

/** A download for people: 4,900,000,000 bytes → "4.9 GB", 400 MB → "400 MB" (as Ollama's page counts). */
export function downloadWords(bytes) {
  if (!(bytes > 0)) return '';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}

/** This computer in words: its chips (board 3), and one line for setup and the Settings row. */
export function computerWords(hw, { ollamaVersion = null } = {}) {
  if (!hw) return { chips: [], line: '', set: false };
  const system = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[hw.platform] ?? '';
  const memory = `${gbWords(hw.totalMb)} GB memory`;
  let chip = 'No graphics card found';
  let line = `${memory}, no graphics card found`;
  if (hw.gpu?.kind === 'card') {
    chip = `${hw.gpu.name ?? 'Graphics card'} · ${gbWords(hw.gpu.totalMb)} GB`;
    line = `${chip}, ${memory}`;
  } else if (hw.gpu?.kind === 'shared') {
    chip = `${hw.gpu.name ?? 'Its chip'} · shares memory`;
    line = `${hw.gpu.name ? `${hw.gpu.name} · ` : ''}${memory} · about ${gbWords(hw.gpu.totalMb)} GB for models`;
  }
  const memoryChip = hw.gpu?.kind === 'shared' ? `${memory} · about ${gbWords(hw.gpu.totalMb)} GB for models` : memory;
  // A few words for the Local models row: the card, or the Mac's chip and memory, or the memory alone.
  const short = hw.gpu?.kind === 'card' ? chip
    : hw.gpu?.kind === 'shared' ? `${hw.gpu.name ? `${hw.gpu.name} · ` : ''}${memory}`
    : `${memory}, no graphics card`;
  return { chips: [system, chip, memoryChip, ollamaVersion ? `Ollama ${ollamaVersion}` : ''].filter(Boolean), line, short, set: hw.from === 'set by you' };
}

/**
 * The model menu's line under each local model (board "Menu"): how it runs here, the one Golaam would
 * start on marked best (rankLocal's first). Words, for the page; the Next terminal's list says too big
 * in the model's name (ollama.mjs ollamaConfig).
 */
export function menuFits(models, { sizes = {}, details = {}, hw = null, env = process.env, totalBytes = os.totalmem() } = {}) {
  if (!hw) return { fits: {}, best: null };
  const { ranked, fits } = rankLocal(models, { sizes, details, hw, env, totalBytes, platform: hw.platform });
  const place = hw.platform === 'darwin' ? 'this Mac' : 'this computer';
  const best = ranked.find(id => fits[id] === 'fits' || fits[id] === 'runs') ?? null;
  const words = (id, fit) => fit === 'fits' ? `Fits ${place}${id === best ? ' · best here' : ''}`
    : fit === 'runs' ? `Runs slowly here${hw.gpu?.kind === 'card' ? `: too big for the ${gbWords(hw.gpu.totalMb)} GB card` : ''}${id === best ? ' · best here' : ''}`
    : hw.gpu?.kind === 'shared' ? `Too big for ${place}: it may freeze` : `Too big for ${place}`;
  return { fits: Object.fromEntries(Object.entries(fits).map(([id, fit]) => [id, { fit, words: words(id, fit) }])), best };
}

/** How fast a model answers here, in a word: on the chip, fast when small; partly on the processor, slow. */
export function speedWord(fit, bytes) {
  if (fit === 'fits') return bytes < 3e9 ? 'fast' : 'okay';
  if (fit === 'runs') return 'slow';
  return null;
}

const FIT_ORDER = { fits: 0, runs: 1, 'too-big': 2 };

/**
 * Each model of the library as the screen shows it: its versions with their fit here, the one a row
 * offers (the biggest that fits, else the smallest that runs, else the smallest), whether it works with
 * Golaam (tools, and memory enough for Golaam's instructions), and what is installed. Models only for
 * embeddings, and versions only in Ollama's cloud, are left out: they cannot answer a chat here.
 */
export function libraryView(library, { hw, installed = {}, env = process.env, totalBytes = os.totalmem(), platform = hw?.platform ?? process.platform } = {}) {
  const out = [];
  for (const m of library?.models ?? []) {
    if (m.capabilities.includes('embedding') && !m.capabilities.includes('tools')) continue;
    const versions = (m.versions ?? []).map(v => {
      const id = `${m.name}:${v.tag}`;
      const fit = localFit({ sizeBytes: v.bytes, kvBytes: null, context: numCtxFor(v.context, { env, totalBytes }) }, hw, platform);
      return { tag: v.tag, id, bytes: v.bytes, size: downloadWords(v.bytes), context: v.context, fit, speed: speedWord(fit, v.bytes), installed: id in installed };
    });
    if (!versions.length) continue;
    const by = level => versions.filter(v => v.fit === level);
    const offered = versions.find(v => v.installed)
      ?? by('fits').sort((a, b) => b.bytes - a.bytes)[0]
      ?? by('runs').sort((a, b) => a.bytes - b.bytes)[0]
      ?? [...versions].sort((a, b) => a.bytes - b.bytes)[0];
    const works = m.capabilities.includes('tools') && versions.some(v => !v.context || numCtxFor(v.context, { env, totalBytes }) >= LOCAL_MIN_CONTEXT);
    const text = `${m.name} ${m.description}`.toLowerCase();
    out.push({
      name: m.name,
      description: m.description,
      capabilities: m.capabilities.filter(c => c !== 'cloud'),
      coding: /\bcod(e|er|ing)\b/.test(text),
      pulls: m.pulls,
      updated: m.updated,
      works,
      versions,
      offered: offered.tag,
    });
  }
  const fitOf = m => FIT_ORDER[m.versions.find(v => v.tag === m.offered)?.fit] ?? 3;
  return out.sort((a, b) => Number(b.works) - Number(a.works) || fitOf(a) - fitOf(b) || b.pulls - a.pulls);
}

/** Golaam's picks that were tested, with their fit here (the screen shows those that do not say too big). */
export function picksView(models, picks = PICKS) {
  const out = [];
  for (const pick of picks.filter(p => p.tested)) {
    const [name, tag] = pick.model.split(':');
    const version = models.find(m => m.name === name)?.versions.find(v => v.tag === tag);
    if (version && version.fit !== 'too-big') out.push({ ...version, name, why: pick.why });
  }
  return out;
}

/** Ollama's download, read as it goes: the sum over its parts of what has come and what will. */
export function pullProgress(parts) {
  let total = 0;
  let completed = 0;
  for (const p of parts.values()) {
    total += p.total;
    completed += Math.min(p.completed, p.total);
  }
  return { total, completed };
}

const MODEL_ID = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*)?:[a-z0-9][a-z0-9._-]*$/i;

export function createLocalModelRoutes({ home, readJson, base = () => ollamaBase(), fetchImpl = fetch, hardware = readComputer, onModelsChanged = () => {}, env = process.env, library = () => readLibrary({ home }), refresh = () => refreshLibrary({ home }) }) {
  const pulls = new Map(); // id → { id, status: 'downloading'|'done'|'failed'|'stopped', completed, total, error, controller }
  const shown = p => ({ id: p.id, status: p.status, completed: p.completed, total: p.total, error: p.error ?? null });

  async function ollamaVersion() {
    try {
      const res = await fetchImpl(`${base()}/api/version`, { signal: AbortSignal.timeout(2_000) });
      return res.ok ? ((await res.json())?.version ?? '') : null;
    } catch {
      return null;
    }
  }

  async function view() {
    // A newer library in the background, at most once a day (never waited for: offline is fine).
    void Promise.resolve().then(refresh).catch(() => {});
    const [version, sizes, hw] = await Promise.all([ollamaVersion(), ollamaSizes({ base: base(), fetchImpl }), Promise.resolve(hardware()).catch(() => null)]);
    const running = version !== null;
    const lib = library();
    const models = libraryView(lib, { hw, installed: sizes, env });
    const known = new Set(models.flatMap(m => m.versions.map(v => v.id)));
    // Installed models the library does not list (made or pulled by other names): shown with their fit.
    const others = Object.keys(sizes).filter(id => !known.has(id));
    const details = others.length ? await ollamaDetails(others, { base: base(), fetchImpl }) : {};
    const installed = Object.entries(sizes).map(([id, bytes]) => {
      const d = details[id];
      const v = models.flatMap(m => m.versions).find(x => x.id === id);
      const fit = v?.fit ?? localFit({ sizeBytes: bytes, kvBytes: d?.kvBytesPerToken, context: numCtxFor(d?.maxContext, { env }) }, hw, hw?.platform);
      return { id, bytes, size: downloadWords(bytes), fit, speed: speedWord(fit, bytes), inLibrary: Boolean(v) };
    });
    return {
      ok: true,
      computer: computerWords(hw, { ollamaVersion: version }),
      ollama: { running, version: version || null },
      models,
      picks: picksView(models),
      installed,
      pulls: [...pulls.values()].map(shown),
      libraryAt: lib.at,
    };
  }

  function startPull(id) {
    const old = pulls.get(id);
    if (old?.status === 'downloading') return old;
    const controller = new AbortController();
    const pull = { id, status: 'downloading', completed: 0, total: 0, error: null, controller };
    pulls.set(id, pull);
    const parts = new Map();
    (async () => {
      const res = await fetchImpl(`${base()}/api/pull`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: id, stream: true }), signal: controller.signal });
      if (!res.ok || !res.body) throw new Error(`Ollama said ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finished = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          let msg;
          try { msg = JSON.parse(line); } catch { continue; }
          if (msg.error) throw new Error(msg.error);
          if (msg.digest && msg.total > 0) {
            parts.set(msg.digest, { total: msg.total, completed: msg.completed ?? 0 });
            Object.assign(pull, pullProgress(parts));
          }
          if (msg.status === 'success') finished = true;
        }
      }
      if (!finished) throw new Error('the download stopped before the end');
      pull.status = 'done';
      pull.completed = pull.total;
      onModelsChanged();
    })().catch(err => {
      if (pull.status !== 'downloading') return;
      pull.status = controller.signal.aborted ? 'stopped' : 'failed';
      pull.error = controller.signal.aborted ? null : String(err?.message ?? err);
    });
    return pull;
  }

  async function remove(id) {
    const res = await fetchImpl(`${base()}/api/delete`, { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: id }), signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new Error(`Ollama said ${res.status}`);
    pulls.delete(id);
    onModelsChanged();
  }

  // The model menu asks each time it lists Ollama's models; Ollama's details are asked at most every 30 s.
  let fitsCache = { key: '', at: 0, value: null };
  async function fitsFor(models) {
    const key = models.join('|');
    if (fitsCache.key === key && Date.now() - fitsCache.at < 30_000) return fitsCache.value;
    const [sizes, details, hw] = await Promise.all([ollamaSizes({ base: base(), fetchImpl }), ollamaDetails(models, { base: base(), fetchImpl }), Promise.resolve(hardware()).catch(() => null)]);
    const value = menuFits(models, { sizes, details, hw, env });
    fitsCache = { key, at: Date.now(), value };
    return value;
  }

  /** The Local models row's few words about this computer. */
  async function computerShort() {
    return computerWords(await Promise.resolve(hardware()).catch(() => null)).short ?? '';
  }

  return {
    pulls,
    fitsFor,
    computerShort,
    forgetFits: () => { fitsCache = { key: '', at: 0, value: null }; },
    async handle(req, res, url) {
      if (!url.pathname.startsWith('/api/local-models')) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const route = `${req.method} ${url.pathname}`;
      try {
        if (route === 'GET /api/local-models') return json(200, await view());
        if (route === 'GET /api/local-models/pulls') return json(200, { ok: true, pulls: [...pulls.values()].map(shown) });
        if (route === 'POST /api/local-models/scan') { forgetHardware(); return json(200, await view()); }
        if (req.method !== 'POST') return false;
        const body = await readJson(req).catch(() => ({}));
        if (route === 'POST /api/local-models/computer') {
          const gb = body?.gpuGb;
          if (gb === null) setOwnComputer(null);
          else if (Number.isFinite(gb) && gb >= 0 && gb <= 1024) setOwnComputer({ gpuMb: Math.round(gb * 1024) });
          else return json(400, { ok: false, error: 'A card\'s memory is a number of GB (0 for none).' });
          onModelsChanged();
          return json(200, await view());
        }
        const id = typeof body?.model === 'string' ? body.model.trim() : '';
        if (!MODEL_ID.test(id)) return json(400, { ok: false, error: 'Not a model name.' });
        if (route === 'POST /api/local-models/pull') {
          const listed = libraryView(library(), { hw: null }).some(m => m.versions.some(v => v.id === id));
          if (!listed) return json(400, { ok: false, error: `${id} is not in Ollama's library.` });
          return json(200, { ok: true, pull: shown(startPull(id)) });
        }
        if (route === 'POST /api/local-models/cancel') {
          const pull = pulls.get(id);
          if (pull?.status === 'downloading') pull.controller.abort();
          return json(200, { ok: true });
        }
        if (route === 'POST /api/local-models/remove') {
          const installed = await ollamaSizes({ base: base(), fetchImpl });
          if (!(id in installed)) return json(400, { ok: false, error: `${id} is not installed.` });
          await remove(id);
          return json(200, { ok: true });
        }
      } catch (err) {
        return json(500, { ok: false, error: String(err?.message ?? err) });
      }
      return false;
    },
  };
}
