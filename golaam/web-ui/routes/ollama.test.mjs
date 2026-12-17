import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import { engineConfig } from './engine-config.mjs';
import { kvBytesPerToken, localFit, numCtxFor, ollamaBase, ollamaConfig, ollamaDetails, ollamaModels, ollamaRow, ollamaSizes, rankLocal } from './ollama.mjs';

// Ollama is a fake fetch here: nothing depends on whether it runs on this machine.
const tags = models => async url => ({ ok: String(url).endsWith('/api/tags'), json: async () => ({ models: models.map(name => ({ name })) }) });

describe('local models (Ollama)', () => {
  test('its address: OLLAMA_BASE_URL, the old OLLAMA_BASE, else this computer', () => {
    expect(ollamaBase({})).toBe('http://127.0.0.1:11434');
    expect(ollamaBase({ OLLAMA_BASE: 'http://box:11434/' })).toBe('http://box:11434');
    expect(ollamaBase({ OLLAMA_BASE_URL: 'http://gpu:11434', OLLAMA_BASE: 'http://box:11434' })).toBe('http://gpu:11434');
  });

  test('its installed models, or none when it does not answer', async () => {
    expect(await ollamaModels({ base: 'http://o', fetchImpl: tags(['qwen2.5:7b', 'gpt-oss:20b']) })).toEqual(['qwen2.5:7b', 'gpt-oss:20b']);
    expect(await ollamaModels({ base: 'http://o', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).toEqual([]);
    expect(await ollamaModels({ base: 'http://o', fetchImpl: async () => ({ ok: false }) })).toEqual([]);
  });

  test('without Golaam\'s provider or details: the OpenAI-style door as before, only with models', () => {
    expect(ollamaConfig(['qwen2.5:7b'], 'http://127.0.0.1:11434')).toEqual({
      provider: { ollama: { npm: '@ai-sdk/openai-compatible', name: 'Ollama (local)', options: { baseURL: 'http://127.0.0.1:11434/v1', headerTimeout: false, chunkTimeout: false }, models: { 'qwen2.5:7b': { name: 'qwen2.5:7b' } } } },
    });
    expect(ollamaConfig([])).toEqual({});
  });

  // Break-it M16: at Ollama's default 4,096 Golaam's ~8,500 tokens of instructions were cut; its /v1 door
  // takes no memory size (measured), its own /api door does.
  const GB = 1024 ** 3;
  test('how much memory a local model gets: 16k, 12k on a small machine, never above its maximum; OLLAMA_NUM_CTX wins', () => {
    expect(numCtxFor(32_768, { env: {}, totalBytes: 16 * GB })).toBe(16_384);
    expect(numCtxFor(32_768, { env: {}, totalBytes: 8 * GB })).toBe(12_288);
    expect(numCtxFor(8_192, { env: {}, totalBytes: 16 * GB })).toBe(8_192);
    expect(numCtxFor(null, { env: {}, totalBytes: 16 * GB })).toBe(16_384);
    expect(numCtxFor(131_072, { env: { OLLAMA_NUM_CTX: '32768' }, totalBytes: 16 * GB })).toBe(32_768);
    expect(numCtxFor(131_072, { env: { OLLAMA_NUM_CTX: 'lots' }, totalBytes: 16 * GB })).toBe(16_384);
  });

  test('what Ollama says of each model: what it can do and its maximum; one it does not describe is left out', async () => {
    const show = async (url, opts) => {
      const { model } = JSON.parse(opts.body);
      if (!String(url).endsWith('/api/show') || model === 'gone:1b') return { ok: false };
      return { ok: true, json: async () => (model === 'qwen2.5:7b' ? { capabilities: ['completion', 'tools'], model_info: { 'qwen2.context_length': 32768 } } : { capabilities: ['completion', 'tools', 'thinking'], model_info: { 'gptoss.context_length': 131072 } }) };
    };
    expect(await ollamaDetails(['qwen2.5:7b', 'gpt-oss:20b', 'gone:1b'], { base: 'http://o', fetchImpl: show })).toEqual({
      'qwen2.5:7b': { capabilities: ['completion', 'tools'], maxContext: 32768, kvBytesPerToken: null },
      'gpt-oss:20b': { capabilities: ['completion', 'tools', 'thinking'], maxContext: 131072, kvBytesPerToken: null },
    });
  });

  // ─── Which local model runs well on this computer ───
  // The user's two models and laptop, as Ollama's own log and list describe them (measured 2026-12-16).
  const QWEN_INFO = { 'general.architecture': 'qwen2', 'qwen2.block_count': 28, 'qwen2.context_length': 32768, 'qwen2.embedding_length': 3584, 'qwen2.attention.head_count': 28, 'qwen2.attention.head_count_kv': 4 };
  const GPTOSS_INFO = { 'general.architecture': 'gpt-oss', 'gpt-oss.block_count': 24, 'gpt-oss.context_length': 131072, 'gpt-oss.embedding_length': 2880, 'gpt-oss.attention.head_count': 64, 'gpt-oss.attention.head_count_kv': 8, 'gpt-oss.attention.key_length': 64, 'gpt-oss.attention.value_length': 64 };
  const SIZES = { 'gpt-oss:20b': 13_793_441_244, 'qwen2.5:7b': 4_683_087_332 };
  const LAPTOP = { totalMb: 16281, gpu: { kind: 'card', totalMb: 6144, freeMb: 6047 }, from: 'nvidia-smi' };
  const details = {
    'qwen2.5:7b': { capabilities: ['completion', 'tools'], maxContext: 32768, kvBytesPerToken: 57344 },
    'gpt-oss:20b': { capabilities: ['completion', 'tools', 'thinking'], maxContext: 131072, kvBytesPerToken: 49152 },
  };

  test("what a token of a chat takes in the model, from its own description (the old Golaam's geometry)", () => {
    // qwen2.5: 28 layers x 4 key-value heads x (128 + 128) x 2 bytes; its head size is 3584 / 28.
    expect(kvBytesPerToken(QWEN_INFO)).toBe(57344);
    // gpt-oss says its key and value lengths: 24 x 8 x (64 + 64) x 2.
    expect(kvBytesPerToken(GPTOSS_INFO)).toBe(49152);
    // A size per layer (a list): its largest. A picture part's numbers are never read.
    expect(kvBytesPerToken({ 'general.architecture': 'x', 'x.block_count': 2, 'x.attention.head_count_kv': [2, 4], 'x.attention.key_length': 64, 'x.vision.block_count': 99 })).toBe(2 * 4 * 128 * 2);
    // No layer count: not known.
    expect(kvBytesPerToken({ 'general.architecture': 'x' })).toBeNull();
    expect(kvBytesPerToken(undefined)).toBeNull();
  });

  test('how a model runs here: on the graphics chip, slower on the processor, or too big', () => {
    const fit = (name, hw, context = 16_384, platform = 'win32') => localFit({ sizeBytes: SIZES[name], kvBytes: details[name].kvBytesPerToken, context }, hw, platform);
    // The laptop: qwen2.5's weights fit the 6 GB card; gpt-oss:20b does not, but fits card and memory together.
    expect(fit('qwen2.5:7b', LAPTOP)).toBe('fits');
    expect(fit('gpt-oss:20b', LAPTOP)).toBe('runs');
    // A Mac with 8 GB: its chip may use about 5.4 GB of it. qwen2.5 at 12k fits; gpt-oss is too big (bug C: a Mac froze).
    const mac8 = { totalMb: 8192, gpu: { kind: 'shared', totalMb: Math.round(8192 * 0.67) } };
    expect(fit('qwen2.5:7b', mac8, 12_288, 'darwin')).toBe('fits');
    expect(fit('gpt-oss:20b', mac8, 16_384, 'darwin')).toBe('too-big');
    // A Mac with 24 GB holds gpt-oss on its chip.
    expect(fit('gpt-oss:20b', { totalMb: 24576, gpu: { kind: 'shared', totalMb: Math.round(24576 * 0.75) } }, 16_384, 'darwin')).toBe('fits');
    // No card, 16 GB: qwen2.5 runs on the processor; gpt-oss is more than it can hold beside Golaam and the browser.
    const plain16 = { totalMb: 16384, gpu: null };
    expect(fit('qwen2.5:7b', plain16)).toBe('runs');
    expect(fit('gpt-oss:20b', plain16)).toBe('too-big');
    // Not known: no size, or no reading of the computer.
    expect(localFit({ sizeBytes: 0, kvBytes: 1, context: 1 }, LAPTOP)).toBeNull();
    expect(localFit({ sizeBytes: SIZES['qwen2.5:7b'] }, null)).toBeNull();
    // No chat geometry: a tenth of the weights stands in for it.
    expect(localFit({ sizeBytes: SIZES['qwen2.5:7b'], kvBytes: null, context: 16_384 }, plain16)).toBe('runs');
  });

  // The old Golaam (8d5923d), measured again on the same laptop 2026-12-16: Ollama listed gpt-oss:20b first (the
  // newest pulled) and Golaam started on it: "offloaded 0/25 layers to GPU", the rehearsal's first answer 5 min 48 s.
  test('the order Golaam starts on: the biggest that fits the graphics chip, never the newest pulled', () => {
    const { ranked, fits } = rankLocal(['gpt-oss:20b', 'qwen2.5:7b'], { sizes: SIZES, details, hw: LAPTOP, env: {}, totalBytes: 16 * GB, platform: 'win32' });
    expect(ranked).toEqual(['qwen2.5:7b', 'gpt-oss:20b']);
    expect(fits).toEqual({ 'qwen2.5:7b': 'fits', 'gpt-oss:20b': 'runs' });
  });

  test('when nothing fits the chip: the smallest still able to use tools; too big and unable last', () => {
    const sizes = { 'big:14b': 9 * GB, 'mid:7b': 4.4 * GB, 'small:3b': 2 * GB, 'tiny:1b': 0.8 * GB, 'huge:70b': 40 * GB, 'embed:v1': 0.3 * GB };
    const can = (caps, maxContext = 32768) => ({ capabilities: caps, maxContext, kvBytesPerToken: 50_000 });
    const d = { 'big:14b': can(['completion', 'tools']), 'mid:7b': can(['completion', 'tools']), 'small:3b': can(['completion', 'tools']), 'tiny:1b': can(['completion', 'tools']), 'huge:70b': can(['completion', 'tools']), 'embed:v1': can(['embedding'], 8192), 'unknown:x': undefined };
    const plain16 = { totalMb: 16384, gpu: null };
    const { ranked, fits } = rankLocal(['huge:70b', 'embed:v1', 'tiny:1b', 'unknown:x', 'big:14b', 'mid:7b', 'small:3b'], { sizes, details: d, hw: plain16, env: {}, totalBytes: 16 * GB });
    // Runs on the processor: big enough ones smallest first, then the tiny one; unknown size; too big; then unable.
    expect(ranked).toEqual(['small:3b', 'mid:7b', 'big:14b', 'tiny:1b', 'unknown:x', 'huge:70b', 'embed:v1']);
    expect(fits['huge:70b']).toBe('too-big');
    // Nothing known of the computer: Ollama's order, as before (unable ones still last).
    expect(rankLocal(['b', 'a'], { sizes: {}, details: {}, hw: null }).ranked).toEqual(['b', 'a']);
  });

  test("a model too big for this computer says so in its name, in every picker; too big comes before too small", () => {
    const entry = path.resolve('/g/golaam/providers/ollama/index.mjs');
    const d = { ...details, 'tiny:1b': { capabilities: ['completion'], maxContext: 2048, kvBytesPerToken: 1 } };
    const models = ollamaConfig(['qwen2.5:7b', 'gpt-oss:20b', 'tiny:1b', 'nodetail:3b'], 'http://127.0.0.1:11434', { details: d, fits: { 'qwen2.5:7b': 'fits', 'gpt-oss:20b': 'too-big', 'tiny:1b': 'too-big', 'nodetail:3b': 'too-big' }, best: 'qwen2.5:7b', entry, env: {}, totalBytes: 16 * GB }).provider.ollama.models;
    expect(models['qwen2.5:7b'].name).toBe('qwen2.5:7b · fits this computer, best here');
    expect(models['gpt-oss:20b'].name).toBe('gpt-oss:20b · too big for this computer');
    expect(models['gpt-oss:20b'].options).toEqual({ think: true, options: { num_ctx: 16384 } });
    expect(models['tiny:1b'].name).toBe('tiny:1b · too big for this computer');
    expect(models['nodetail:3b']).toEqual({ name: 'nodetail:3b · too big for this computer' });
    // Board "models for this computer", Terminal: each says how it runs here; on a Mac, "this Mac".
    const mac = ollamaConfig(['a:7b', 'b:20b', 'c:70b'], 'http://o', { details, fits: { 'a:7b': 'fits', 'b:20b': 'runs', 'c:70b': 'too-big' }, best: 'b:20b', place: 'this Mac', entry, env: {} }).provider.ollama.models;
    expect([mac['a:7b'].name, mac['b:20b'].name, mac['c:70b'].name]).toEqual(['a:7b · fits this Mac', 'b:20b · runs slowly here, best here', 'c:70b · too big for this Mac']);
  });

  test("its sizes from Ollama's list; a model without one is left out", async () => {
    const list = async url => ({ ok: String(url).endsWith('/api/tags'), json: async () => ({ models: [{ name: 'a:1b', size: 1000 }, { name: 'b:2b' }, { name: 'c:3b', size: 0 }] }) });
    expect(await ollamaSizes({ base: 'http://o', fetchImpl: list })).toEqual({ 'a:1b': 1000 });
    expect(await ollamaSizes({ base: 'http://o', fetchImpl: async () => { throw new Error('ECONNREFUSED'); } })).toEqual({});
  });

  test("Golaam's provider at Ollama's own door: each model's memory, told to OpenCode; thinking only where it can", () => {
    const details = {
      'qwen2.5:7b': { capabilities: ['completion', 'tools'], maxContext: 32768 },
      'gpt-oss:20b': { capabilities: ['completion', 'tools', 'thinking'], maxContext: 131072 },
      'tiny:1b': { capabilities: ['completion'], maxContext: 2048 },
    };
    // A full path on this system (C:\g\… on Windows, /g/… on Mac and Linux), as engineConfig's path.join gives.
    const entry = path.resolve('/g/golaam/providers/ollama/index.mjs');
    const config = ollamaConfig(['qwen2.5:7b', 'gpt-oss:20b', 'tiny:1b', 'unknown:3b'], 'http://127.0.0.1:11434', { details, entry, env: {}, totalBytes: 16 * GB });
    const p = config.provider.ollama;
    expect(p.npm).toMatch(/^file:\/\/\/([A-Za-z]:\/)?g\/golaam\/providers\/ollama\/index\.mjs$/);
    expect(p.options).toEqual({ baseURL: 'http://127.0.0.1:11434/api', headerTimeout: false, chunkTimeout: false });
    expect(p.models['qwen2.5:7b']).toEqual({ name: 'qwen2.5:7b', limit: { context: 16384, output: 4096 }, tool_call: true, reasoning: false, attachment: false, options: { think: false, options: { num_ctx: 16384 } } });
    expect(p.models['gpt-oss:20b'].options).toEqual({ think: true, options: { num_ctx: 16384 } });
    expect(p.models['tiny:1b'].name).toBe('tiny:1b · too small for Golaam (holds 2,048 tokens)');
    expect(p.models['tiny:1b'].limit).toEqual({ context: 2048, output: 512 });
    expect(p.models['unknown:3b']).toEqual({ name: 'unknown:3b' });
  });

  // The user, 2026-11-10: "painfully slow". OpenCode names a chat with the provider's small model (family
  // gpt-nano), else with the chat model itself: for Ollama that was a whole extra request, sent BEFORE the
  // question (measured: 9 of 25 minutes without a GPU). As ChatGPT Web's, the title is made on the computer.
  test("a chat is named on this computer, not by the model: Golaam's provider has a hidden titles model", () => {
    const entry = path.resolve('/g/golaam/providers/ollama/index.mjs');
    const models = ollamaConfig(['qwen2.5:7b'], 'http://127.0.0.1:11434', { entry }).provider.ollama.models;
    expect(Object.keys(models)).toEqual(['qwen2.5:7b', 'titles']);
    expect(models.titles.family).toBe('gpt-nano');
    expect(models.titles.options).toEqual({ golaamHidden: true });
    expect(models.titles.tool_call).toBe(false);
    // The OpenAI-style door has no such model (it is the plain package, which would ask Ollama for "titles").
    expect(Object.keys(ollamaConfig(['qwen2.5:7b'], 'http://127.0.0.1:11434').provider.ollama.models)).toEqual(['qwen2.5:7b']);
  });

  // The user, 2026-11-10: a local model "sometimes never answers". OpenCode gives up on a provider that sends
  // nothing for 300 s (provider.ts timeoutFetch: headerTimeout, chunkTimeout) and asks again from the start; a
  // slow computer reading Golaam's prompt takes longer (Ollama's log: four /api/chat ended at 4m59s, "cancel
  // task"). The old Golaam waited without a clock (its ollama.ts: timeout false); Stop ends the wait.
  test('a local model is waited for without a clock: OpenCode never gives up on it at 5 minutes, at either door', () => {
    const entry = path.resolve('/g/golaam/providers/ollama/index.mjs');
    for (const config of [ollamaConfig(['qwen2.5:7b'], 'http://127.0.0.1:11434', { entry }), ollamaConfig(['qwen2.5:7b'], 'http://127.0.0.1:11434')]) {
      const { options } = config.provider.ollama;
      // false, never 0: OpenCode's config takes a positive number or false, and refuses anything else.
      expect(options.headerTimeout).toBe(false);
      expect(options.chunkTimeout).toBe(false);
      // No whole-request clock either (OpenCode sets none unless asked).
      expect(options.timeout).toBeUndefined();
    }
  });

  test("its row, in the old words; models found after OpenCode started say how to offer them", () => {
    expect(ollamaRow([])).toEqual({ id: 'local', kind: 'local', label: 'Local models (Ollama)', connected: false, detail: 'Ollama is not running, or has no models', provider: 'ollama' });
    expect(ollamaRow(['a', 'b', 'c', 'd']).detail).toBe('4 installed');
    expect(ollamaRow(['a', 'b'], { computer: 'GeForce GTX 1060 · 6 GB' }).detail).toBe('2 installed · GeForce GTX 1060 · 6 GB');
    expect(ollamaRow([], { computer: 'Apple M1 · 8 GB memory' }).detail).toBe('Ollama is not running, or has no models · Apple M1 · 8 GB memory');
    expect(ollamaRow(['a'], { offered: false }).detail).toBe('1 installed · start Golaam again to offer them');
  });

  test('the engine setup adds it beside the other providers', async () => {
    const store = { token: async () => 'plan-token-1234567890abcdef' };
    const content = await engineConfig({ repoRoot: 'C:/g', home: 'C:/h-none', url: () => 'http://x', token: 't', claudePlanStore: store, localModels: async () => ['qwen2.5:7b'], ollamaFetch: async () => ({ ok: false }), hardware: async () => null }).extraConfig();
    expect(Object.keys(content.provider).sort()).toEqual(['claude-plan', 'ollama']);
    const without = await engineConfig({ repoRoot: 'C:/g', home: 'C:/h-none', url: () => 'http://x', token: 't', claudePlanStore: store, localModels: async () => [] }).extraConfig();
    expect(Object.keys(without.provider)).toEqual(['claude-plan']);
  });
});
