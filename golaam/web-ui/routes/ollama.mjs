// ─────────────────────────────────────────────────────────────────────────────
// Local models (Ollama): the account row, and the provider OpenCode gets
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's "Local models (Ollama)" row (its src/services/connections.ts:
// the label, the first three models, "Ollama is not running, or has no
// models"), and its local provider, now an OpenCode provider with the models
// Ollama has installed when OpenCode starts. Through Ollama's own door
// (/api, golaam/providers/ollama), as the old Golaam's was: its OpenAI-style
// door (/v1) cannot be given a memory size, and at Ollama's 4,096 Golaam's
// instructions were cut (break-it M16, measured 2026-11-05).
// ─────────────────────────────────────────────────────────────────────────────
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { hardware } from './hardware.mjs';
import { TITLES_MODEL, titlesModelConfig } from './titles-model.mjs';

export const OLLAMA_PROVIDER = 'ollama';

/** Ollama's address: OLLAMA_BASE_URL (or the old OLLAMA_BASE), else its default on this computer. */
export function ollamaBase(env = process.env) {
  return (env.OLLAMA_BASE_URL || env.OLLAMA_BASE || 'http://127.0.0.1:11434').replace(/\/+$/, '');
}

/** Ollama's list of installed models ({name, size} each), or [] when it does not answer (2 s at most). */
async function ollamaTags({ base = ollamaBase(), fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(`${base}/api/tags`, { signal: AbortSignal.timeout(2_000) });
    if (!res.ok) return [];
    const body = await res.json();
    return (Array.isArray(body?.models) ? body.models : []).filter(m => typeof m?.name === 'string' && m.name);
  } catch {
    return [];
  }
}

/** The models Ollama has installed, or [] when it does not answer (2 s at most). */
export async function ollamaModels(options = {}) {
  return (await ollamaTags(options)).map(m => m.name);
}

/** Each installed model's size on disk in bytes (Ollama's list says it); a model it gives none for is left out. */
export async function ollamaSizes(options = {}) {
  return Object.fromEntries((await ollamaTags(options)).filter(m => Number(m.size) > 0).map(m => [m.name, Number(m.size)]));
}

/**
 * The least memory (tokens) a local model needs in Golaam: its instructions and short tool list alone are
 * ~8,500 (measured 2026-11-05, break-it M16), and a chat needs room beside them.
 */
export const LOCAL_MIN_CONTEXT = 12_288;
/** Room kept for an answer (OpenCode shortens a chat at the memory minus this). */
const LOCAL_OUTPUT = 4096;

/**
 * How much memory a local model gets (Ollama's num_ctx), the same for every message (a change makes
 * Ollama load the model again). Ollama's own default is 4,096, which cut Golaam's instructions: the old
 * Golaam asked for 16k on Windows (its src/services/api/ollama.ts defaultNumCtx); its smaller sizes (8k on
 * a Mac, 4k on a small machine) were for its ~1,700-token prompt, so here 16k everywhere and 12k on a
 * machine with 8 GB or less, never above the model's own maximum. OLLAMA_NUM_CTX (the old name) overrides.
 */
export function numCtxFor(maxContext, { env = process.env, totalBytes = os.totalmem() } = {}) {
  const asked = Math.floor(Number(env.OLLAMA_NUM_CTX));
  const wanted = asked >= 2048 ? asked : totalBytes > 0 && totalBytes <= 8 * 1024 ** 3 ? LOCAL_MIN_CONTEXT : 16_384;
  return Number.isFinite(maxContext) && maxContext > 0 ? Math.min(wanted, maxContext) : wanted;
}

/**
 * One number of a model's description for its own architecture ("qwen2" + "block_count" reads
 * "qwen2.block_count"), never a picture part's ("….vision.…"); a list (a size per layer) gives its largest.
 * As the old Golaam's ollamaGpuFit.ts archNum.
 */
function archNumber(info, arch, field) {
  const key = arch && `${arch}.${field}` in info ? `${arch}.${field}` : Object.keys(info).find(k => k.endsWith(`.${field}`) && !k.includes('.vision.'));
  const raw = key ? info[key] : undefined;
  const value = Array.isArray(raw) ? Math.max(...raw.map(Number).filter(Number.isFinite)) : Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * The memory one token of a chat takes in the model (bytes; its "KV cache"): layers × key-value heads ×
 * (key + value length) × 2 bytes. From the model's own description, as the old Golaam's probeModelGeometry
 * (7f2f269); null when it does not say how many layers it has.
 */
export function kvBytesPerToken(info) {
  const arch = typeof info?.['general.architecture'] === 'string' ? info['general.architecture'] : '';
  const layers = archNumber(info ?? {}, arch, 'block_count');
  if (!layers) return null;
  const heads = archNumber(info, arch, 'attention.head_count');
  // No key-value head count (some newer designs leave it out): a usual share of the heads, as the old Golaam did.
  const kvHeads = archNumber(info, arch, 'attention.head_count_kv') ?? (heads ? Math.max(1, Math.round(heads / 4)) : 4);
  const embedding = archNumber(info, arch, 'embedding_length');
  const keyLength = archNumber(info, arch, 'attention.key_length') ?? (embedding && heads ? embedding / heads : 128);
  const valueLength = archNumber(info, arch, 'attention.value_length') ?? keyLength;
  return Math.round(layers * kvHeads * (keyLength + valueLength) * 2);
}

/**
 * What Ollama says of each model (its /api/show): what it can do (tools, thinking, vision), the most
 * memory it can hold, and what a token of a chat takes (kvBytesPerToken); a model it does not describe
 * within 3 s is left out (it is offered as before).
 */
export async function ollamaDetails(models, { base = ollamaBase(), fetchImpl = fetch } = {}) {
  const one = async name => {
    try {
      const res = await fetchImpl(`${base}/api/show`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(3_000) });
      if (!res.ok) return null;
      const body = await res.json();
      const info = body?.model_info && typeof body.model_info === 'object' ? body.model_info : {};
      const maxContext = Number(Object.entries(info).find(([key]) => key.endsWith('.context_length'))?.[1]);
      return [name, { capabilities: Array.isArray(body?.capabilities) ? body.capabilities : [], maxContext: Number.isFinite(maxContext) ? maxContext : null, kvBytesPerToken: kvBytesPerToken(info) }];
    } catch {
      return null;
    }
  };
  return Object.fromEntries((await Promise.all((models ?? []).map(one))).filter(Boolean));
}

// ─── Which local model runs well on this computer ──────────────────────────
// The old Golaam's ollamaGpuFit.ts (8d5923d): Golaam started on Ollama's first-listed model, the newest
// pulled, and on the user's 6 GB GTX 1060 that was gpt-oss:20b (12.85 GB). Measured again 2026-12-16 in
// Ollama's own log (0.30.10): "offloaded 0/25 layers to GPU", all on the processor: the rehearsal's
// first answer took 5 min 48 s. qwen2.5:7b (4.36 GB): 15 of 29 layers on the card. A Mac froze on
// gemma4:e4b (2026-12-15, bug C). Odysseus (services/hwfit/fit.py, from llmfit) sizes a model the same
// way: its weights, plus its chat memory at the context it is given, plus working room.

const WEIGHT_SHARE = 0.95; // a model's file is a little bigger than its weights in memory (the old Golaam measured 0.92-0.94)
const WORKING_MB = 300; // the room a model needs to work, whatever its size (the old Golaam's COMPUTE_RESERVE_MIB)
const CARD_MARGIN_MB = 256; // a model whose weights fit the card's memory but this runs mostly on the card (the old picker)
const MIB = 1024 ** 2;

/** What the computer keeps for itself, Golaam and the browser while a model works: 3 GB, or a quarter of a big one. */
const keptForComputerMb = totalMb => Math.max(3072, Math.round(totalMb * 0.25));
/** What a card leaves to the screen and other programs (the old Golaam's display reserve: Windows ~2 GB). */
const keptForScreenMb = platform => (platform === 'win32' ? 2048 : 512);

/**
 * How a model runs on this computer: 'fits' (on the graphics chip, fast), 'runs' (partly or wholly on the
 * processor: it works, slower), 'too-big' (more than the computer can hold: very slow, or the computer
 * freezes), or null when its size is not known. `sizeBytes` from Ollama's list, `kvBytes` per token
 * (kvBytesPerToken; unknown: a tenth of the weights), `context` the memory it is given (numCtxFor).
 * A Mac's chip shares the computer's memory, so there going past its share means the whole computer waits.
 */
export function localFit({ sizeBytes, kvBytes, context }, hw, platform = process.platform) {
  if (!(sizeBytes > 0) || !hw) return null;
  const weightsMb = (sizeBytes / MIB) * WEIGHT_SHARE;
  const chatMb = kvBytes > 0 && context > 0 ? (kvBytes * context) / MIB : weightsMb / 10;
  const needMb = weightsMb + chatMb + WORKING_MB;
  const computerMb = hw.totalMb - keptForComputerMb(hw.totalMb);
  if (hw.gpu?.kind === 'shared') return needMb <= hw.gpu.totalMb ? 'fits' : 'too-big';
  if (hw.gpu?.kind === 'card') {
    if (weightsMb <= hw.gpu.totalMb - CARD_MARGIN_MB) return 'fits';
    return needMb <= hw.gpu.totalMb - keptForScreenMb(platform) + computerMb ? 'runs' : 'too-big';
  }
  return needMb <= computerMb ? 'runs' : 'too-big';
}

/** About 3 billion parameters at Ollama's usual size: below it a model rarely uses Golaam's tools well. */
const SMALLEST_ABLE_BYTES = 1.5 * 1024 ** 3;

/**
 * Each model's fit here (localFit), and the models in the order Golaam would start on them: one that fits
 * the graphics chip, the biggest first (a bigger model is more able, and still fast); else one that runs on
 * the processor, the smallest still big enough to use tools first (there every extra GB slows each answer);
 * then those of unknown size in Ollama's order; then the too big, smallest first. A model that cannot use
 * tools, or holds less than Golaam's instructions (LOCAL_MIN_CONTEXT), comes after all of them.
 */
export function rankLocal(models, { sizes = {}, details = {}, hw = null, env = process.env, totalBytes = os.totalmem(), platform = process.platform } = {}) {
  const fits = {};
  for (const name of models ?? []) {
    const d = details[name];
    const level = localFit({ sizeBytes: sizes[name], kvBytes: d?.kvBytesPerToken, context: numCtxFor(d?.maxContext, { env, totalBytes }) }, hw, platform);
    if (level) fits[name] = level;
  }
  const able = name => {
    const d = details[name];
    return !d || (d.capabilities.includes('tools') && numCtxFor(d.maxContext, { env, totalBytes }) >= LOCAL_MIN_CONTEXT);
  };
  const size = name => sizes[name] ?? 0;
  const bigEnough = name => size(name) >= SMALLEST_ABLE_BYTES;
  const group = (list, level) => list.filter(n => fits[n] === level);
  const order = list => [
    ...group(list, 'fits').sort((a, b) => size(b) - size(a)),
    ...group(list, 'runs').filter(bigEnough).sort((a, b) => size(a) - size(b)),
    ...group(list, 'runs').filter(n => !bigEnough(n)).sort((a, b) => size(b) - size(a)),
    ...list.filter(n => !fits[n]),
    ...group(list, 'too-big').sort((a, b) => size(a) - size(b)),
  ];
  const all = (models ?? []).filter(n => typeof n === 'string' && n);
  return { ranked: [...order(all.filter(able)), ...order(all.filter(n => !able(n)))], fits };
}

/**
 * A local model is waited for without a clock. OpenCode gives up on a provider that sends nothing for
 * 300 s (packages/opencode/src/provider/provider.ts timeoutFetch) and asks again from the start: right for
 * a service on the internet, wrong for a model on this computer, which is only slow (the user, 2026-11-10:
 * "sometimes it never answers"; Ollama's log: /api/chat ended at 4m59s, again and again). The old Golaam
 * waited the same way (its ollama.ts: timeout false). Stop still ends the wait (the request's own signal).
 * `false`, never 0: OpenCode's config takes a positive number or false.
 */
const LOCAL_WAIT = { headerTimeout: false, chunkTimeout: false };

/**
 * OpenCode's config for it, when it has models: Golaam's provider for Ollama's own door (<base>/api,
 * golaam/providers/ollama, loaded by `entry`'s file:// address), which takes a memory size per request.
 * Each model: that size (numCtxFor) and OpenCode told it, so a long chat is shortened before Ollama cuts
 * the start; thinking only for a model that can (Ollama refuses `think` from one that cannot: measured);
 * tools and pictures as Ollama says. Each model's name says how it runs here (`fits`, rankLocal's; board
 * "models for this computer", Terminal): "fits this computer, best here" (`best`: the one Golaam would start
 * on), "runs slowly here", "too big for this computer". Too big comes first, it is the one that hurts; then
 * too small for Golaam's instructions. `place`: "this Mac" on a Mac.
 */
export function ollamaConfig(models, base = ollamaBase(), { details = {}, fits = {}, best = null, place = 'this computer', entry, env = process.env, totalBytes = os.totalmem() } = {}) {
  if (!models?.length) return {};
  const model = name => {
    const d = details[name];
    const tooBig = fits[name] === 'too-big' ? `${name} · too big for ${place}` : '';
    const here = fits[name] === 'fits' ? `${name} · fits ${place}${name === best ? ', best here' : ''}`
      : fits[name] === 'runs' ? `${name} · runs slowly here${name === best ? ', best here' : ''}` : name;
    if (!d) return { name: tooBig || here };
    const ctx = numCtxFor(d.maxContext, { env, totalBytes });
    const can = what => d.capabilities.includes(what);
    return {
      name: tooBig || (ctx < LOCAL_MIN_CONTEXT ? `${name} · too small for Golaam (holds ${ctx.toLocaleString('en-US')} tokens)` : here),
      limit: { context: ctx, output: Math.min(LOCAL_OUTPUT, Math.floor(ctx / 4)) },
      tool_call: can('tools'),
      reasoning: can('thinking'),
      attachment: can('vision'),
      options: { think: can('thinking'), options: { num_ctx: ctx } },
    };
  };
  return {
    provider: {
      [OLLAMA_PROVIDER]: {
        npm: entry ? pathToFileURL(entry).href : '@ai-sdk/openai-compatible',
        name: 'Ollama (local)',
        options: { baseURL: entry ? `${base}/api` : `${base}/v1`, ...LOCAL_WAIT },
        // Golaam's provider names a chat on this computer (routes/titles-model.mjs): without that entry
        // OpenCode asks the chat model for a title, before the question, and Ollama does one thing at a time.
        models: { ...Object.fromEntries(models.map(name => [name, model(name)])), ...(entry ? { [TITLES_MODEL]: titlesModelConfig() } : {}) },
      },
    },
  };
}

/**
 * As the engine starts: {config} (the models, what Ollama says of each, Golaam's provider in `repoRoot`)
 * and {ranked} (the models in the order Golaam would start on them on this computer, rankLocal).
 * `hw`: this computer (routes/hardware.mjs), read once per process.
 */
export async function ollamaProvider(models, { repoRoot, base = ollamaBase(), fetchImpl = fetch, env = process.env, hw = hardware } = {}) {
  if (!models?.length) return { config: {}, ranked: [] };
  const entry = path.join(repoRoot, 'golaam', 'providers', 'ollama', 'index.mjs');
  const [details, sizes, computer] = await Promise.all([ollamaDetails(models, { base, fetchImpl }), ollamaSizes({ base, fetchImpl }), Promise.resolve(hw()).catch(() => null)]);
  const { ranked, fits } = rankLocal(models, { sizes, details, hw: computer, env });
  const best = ranked.find(name => fits[name] === 'fits' || fits[name] === 'runs') ?? null;
  const place = (computer?.platform ?? process.platform) === 'darwin' ? 'this Mac' : 'this computer';
  return { config: ollamaConfig(models, base, { details, fits, best, place, entry, env }), ranked };
}

/**
 * Its row on Accounts & models: how many are installed and this computer's card (board "models for this
 * computer": "2 installed · GTX 1060 · 6 GB"; the page adds the one in use), its button opening Models for
 * this computer. `offered`: whether OpenCode has them now (it reads Ollama's models when it starts, so
 * models installed or an Ollama started later show after golaam-next starts again). `computer`: the
 * card in a few words (routes/local-models.mjs computerWords' short), or nothing.
 */
export function ollamaRow(models, { offered = true, computer = '' } = {}) {
  const on = models.length > 0;
  const listed = [`${models.length} installed`, computer].filter(Boolean).join(' · ');
  return {
    id: 'local',
    kind: 'local',
    label: 'Local models (Ollama)',
    connected: on,
    detail: !on ? `Ollama is not running, or has no models${computer ? ` · ${computer}` : ''}` : offered ? listed : `${listed} · start Golaam again to offer them`,
    provider: OLLAMA_PROVIDER,
  };
}
