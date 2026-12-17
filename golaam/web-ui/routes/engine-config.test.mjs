import { expect, test } from 'bun:test';
import { engineConfig } from './engine-config.mjs';

const store = { token: async () => 'plan-token-1234567890abcdef' };

test('nothing is read until OpenCode starts: the token and the address come later', async () => {
  let ready = false;
  const config = engineConfig({
    repoRoot: 'C:/g', home: 'C:/h',
    url: () => { if (!ready) throw new Error('read too early'); return 'http://127.0.0.1:3747'; },
    token: () => { if (!ready) throw new Error('read too early'); return 'server-token'; },
    claudePlanStore: store,
  });
  ready = true;
  const content = await config.extraConfig();
  expect(content.provider['claude-plan'].options).toMatchObject({ golaamUrl: 'http://127.0.0.1:3747', golaamToken: 'server-token' });
});

test('a plain token works too', async () => {
  const content = await engineConfig({ repoRoot: 'C:/g', home: 'C:/h', url: () => 'http://x', token: 'tok', claudePlanStore: store }).extraConfig();
  expect(content.provider['claude-plan'].options.golaamToken).toBe('tok');
});

test('every part joins: Claude on the plan, ChatGPT Web and a custom provider all stay (one used to replace another)', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ec-'));
  try {
    fs.writeFileSync(path.join(home, 'providers.json'), JSON.stringify({ fireworks: { label: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1/', model: 'llama', envKey: 'FIREWORKS_API_KEY' } }));
    const chatgptState = async () => ({ ok: true, signedIn: true, models: ['gpt-5.6'], catalog: [{ id: 'gpt-5.6', label: 'GPT 5.6', context: 200000 }] });
    const content = await engineConfig({ repoRoot: 'C:/g', home, url: () => 'http://x', token: 'tok', claudePlanStore: store, chatgptState }).extraConfig();
    expect(Object.keys(content.provider).sort()).toEqual(['chatgpt-web', 'claude-plan', 'fireworks']);
    expect(content.provider.fireworks).toEqual({ npm: '@ai-sdk/openai-compatible', name: 'Fireworks', env: ['FIREWORKS_API_KEY'], options: { baseURL: 'https://api.fireworks.ai/inference/v1/' }, models: { llama: { name: 'llama' } } });
    // Golaam's plugins are all still there too.
    expect(content.plugin.length).toBeGreaterThan(5);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("OpenCode's own paid services (Zen, Go) are switched off in Golaam's engine: they refuse Golaam, and Golaam never offers them", async () => {
  const content = await engineConfig({ repoRoot: 'C:/g', home: 'C:/h', url: () => 'http://x', token: 'tok', claudePlanStore: store }).extraConfig();
  expect(content.disabled_providers).toEqual(['opencode', 'opencode-go']);
});

test("sharing is off: OpenCode's share uploads a chat to its own website (Golaam is private by design)", async () => {
  const content = await engineConfig({ repoRoot: 'C:/g', home: 'C:/h', url: () => 'http://x', token: 'tok', claudePlanStore: store }).extraConfig();
  expect(content.share).toBe('disabled');
});

// Found live 2026-10-20 (step 3): with GEMINI_API_KEY in .env, Google was listed as connected but every
// call failed "Google Generative AI API key is missing": OpenCode passes a key on only when its provider
// takes one name (provider.ts, `provider.env.length === 1`), Google takes two, and Google's library reads
// GOOGLE_GENERATIVE_AI_API_KEY only. The engine is given the key under that name too.
test("a key the provider's library reads under another name reaches it (Gemini)", async () => {
  const config = env => engineConfig({ repoRoot: 'C:/g', home: 'C:/h', url: () => 'http://x', token: 'tok', claudePlanStore: { token: async () => null }, env });
  expect((await config({ GEMINI_API_KEY: 'gem-key' }).extraEnv()).GOOGLE_GENERATIVE_AI_API_KEY).toBe('gem-key');
  // One the user set themselves wins; no key, nothing.
  expect((await config({ GEMINI_API_KEY: 'gem-key', GOOGLE_GENERATIVE_AI_API_KEY: 'own' }).extraEnv()).GOOGLE_GENERATIVE_AI_API_KEY).toBeUndefined();
  expect((await config({}).extraEnv()).GOOGLE_GENERATIVE_AI_API_KEY).toBeUndefined();
  expect((await config({ GEMINI_API_KEY: '  ' }).extraEnv()).GOOGLE_GENERATIVE_AI_API_KEY).toBeUndefined();
});

// Found live (2026-12-14, the Next terminal on a fresh home with only a Gemini key): the terminal's model was
// "Nano Banana Pro" (google/gemini-3-pro-image), an image model Google's free tier does not give. Nothing was
// picked, so the engine chose: OpenCode's sort prefers ids holding "gemini-3-pro", and only the image model
// does now. The page uses Golaam's model for the key (keys/rows.mjs golaamModel); the engine now does too.
test("only keys from Golaam's own rows (Settings > Keys): the engine's default model is Golaam's model for the key, if the catalogue offers it", async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ec-model-'));
  const put = (rel, value) => { fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true }); fs.writeFileSync(path.join(home, rel), JSON.stringify(value)); };
  const catalogue = { google: { models: { 'gemini-3-pro-image': {}, 'gemini-flash-lite-latest': {} } }, openrouter: { models: { 'nvidia/nemotron-3-ultra-550b-a55b:free': {}, 'openai/gpt-5': {} } } };
  const model = async (env, more = {}) => (await engineConfig({ repoRoot: 'C:/g', home, url: () => 'http://x', token: 'tok', claudePlanStore: { token: async () => null }, env, ...more }).extraConfig()).model;
  try {
    put('opencode/cache/opencode/models.json', catalogue);
    expect(await model({ GEMINI_API_KEY: 'g' })).toBe('google/gemini-flash-lite-latest');
    expect(await model({ OPENROUTER_API_KEY: 'o' })).toBe('openrouter/nvidia/nemotron-3-ultra-550b-a55b:free');
    // No key: nothing set.
    expect(await model({})).toBeUndefined();
    // Another way to answer: the engine picks as before.
    expect(await model({ GEMINI_API_KEY: 'g' }, { claudePlanStore: { token: async () => 'plan-token-1234567890abcdef' } })).toBeUndefined();
    expect(await model({ GEMINI_API_KEY: 'g' }, { chatgptState: async () => ({ ok: true, signedIn: true, models: ['gpt-5.6'], catalog: [{ id: 'gpt-5.6', label: 'GPT 5.6', context: 200000 }] }) })).toBeUndefined();
    // The rehearsal (2026-12-15): with Ollama beside the key the engine's pick was Nano Banana Pro again, and with
    // Ollama alone Golaam's titles helper. The page's first pick now: the key's Golaam model, else Ollama's first.
    // Ollama is a fake here, and so is the computer: nothing depends on what this machine has.
    const noOllama = { ollamaFetch: async () => ({ ok: false }), hardware: async () => null };
    expect(await model({ GEMINI_API_KEY: 'g' }, { localModels: async () => ['llama3'], ...noOllama })).toBe('google/gemini-flash-lite-latest');
    // Nothing known of the models or the computer: Ollama's first, as before.
    expect(await model({}, { localModels: async () => ['gpt-oss:20b', 'qwen2.5:7b'], ...noOllama })).toBe('ollama/gpt-oss:20b');
    // A key the last check refused cannot answer: the next way, as the page skips it.
    expect(await model({ GEMINI_API_KEY: 'g' }, { localModels: async () => ['llama3'], refused: () => new Set(['google']), ...noOllama })).toBe('ollama/llama3');
    expect(await model({ GEMINI_API_KEY: 'g', OPENROUTER_API_KEY: 'o' }, { refused: () => new Set(['google']) })).toBe('openrouter/nvidia/nemotron-3-ultra-550b-a55b:free');
    expect(await model({ GEMINI_API_KEY: 'g' }, { refused: () => new Set(['google']) })).toBeUndefined();
    // A model set in OpenCode's own config (the env's, or its file) wins.
    expect(await model({ GEMINI_API_KEY: 'g', OPENCODE_CONFIG_CONTENT: JSON.stringify({ model: 'google/gemini-2.5-pro' }) })).toBeUndefined();
    put('opencode/data/opencode/auth.json', { openai: { type: 'oauth' } });
    expect(await model({ GEMINI_API_KEY: 'g' })).toBeUndefined();
    fs.rmSync(path.join(home, 'opencode/data/opencode/auth.json'));
    // Not in the catalogue (or no catalogue yet): never a model the engine cannot find.
    put('opencode/cache/opencode/models.json', { google: { models: { 'gemini-3-pro-image': {} } } });
    expect(await model({ GEMINI_API_KEY: 'g' })).toBeUndefined();
    fs.rmSync(path.join(home, 'opencode/cache/opencode/models.json'));
    expect(await model({ GEMINI_API_KEY: 'g' })).toBeUndefined();
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

// The old Golaam (8d5923d), and again on the same laptop 2026-12-16: with gpt-oss:20b (12.85 GB, the newest pulled,
// so Ollama's first) and qwen2.5:7b (4.36 GB) on a 6 GB GTX 1060, Golaam started on gpt-oss: Ollama's log said
// "offloaded 0/25 layers to GPU", and the rehearsal's first answer took 5 min 48 s. The default is now the
// model that runs best on this computer, on the page and the Next terminal alike; one too big says so.
test('with only Ollama, the default model is the one that runs best on this computer, never the newest pulled', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ec-local-'));
  const list = [{ name: 'gpt-oss:20b', size: 13_793_441_244 }, { name: 'qwen2.5:7b', size: 4_683_087_332 }];
  const info = {
    'gpt-oss:20b': { 'general.architecture': 'gpt-oss', 'gpt-oss.block_count': 24, 'gpt-oss.context_length': 131072, 'gpt-oss.attention.head_count': 64, 'gpt-oss.attention.head_count_kv': 8, 'gpt-oss.attention.key_length': 64, 'gpt-oss.attention.value_length': 64 },
    'qwen2.5:7b': { 'general.architecture': 'qwen2', 'qwen2.block_count': 28, 'qwen2.context_length': 32768, 'qwen2.embedding_length': 3584, 'qwen2.attention.head_count': 28, 'qwen2.attention.head_count_kv': 4 },
  };
  const ollamaFetch = async (url, opts) => {
    if (String(url).endsWith('/api/tags')) return { ok: true, json: async () => ({ models: list }) };
    const { model } = JSON.parse(opts.body);
    return { ok: true, json: async () => ({ capabilities: ['completion', 'tools'], model_info: info[model] }) };
  };
  const laptop = async () => ({ totalMb: 16281, gpu: { kind: 'card', totalMb: 6144, freeMb: 6047 }, from: 'nvidia-smi' });
  const mac8 = async () => ({ totalMb: 8192, gpu: { kind: 'shared', totalMb: 5489, freeMb: null }, from: 'Apple Silicon' });
  const run = hardware => engineConfig({ repoRoot: 'C:/g', home, url: () => 'http://x', token: 'tok', claudePlanStore: { token: async () => null }, env: {}, localModels: async () => list.map(m => m.name), ollamaFetch, hardware }).extraConfig();
  try {
    const onLaptop = await run(laptop);
    expect(onLaptop.model).toBe('ollama/qwen2.5:7b');
    expect(onLaptop.provider.ollama.models['gpt-oss:20b'].name).toBe('gpt-oss:20b · runs slowly here');
    expect(onLaptop.provider.ollama.models['qwen2.5:7b'].name).toBe('qwen2.5:7b · fits this computer, best here');
    // A Mac with 8 GB cannot hold gpt-oss (bug C, 2026-12-15: a Mac froze on a model too big for it).
    const onMac = await run(mac8);
    expect(onMac.model).toBe('ollama/qwen2.5:7b');
    expect(onMac.provider.ollama.models['gpt-oss:20b'].name).toBe('gpt-oss:20b · too big for this computer');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
