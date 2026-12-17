import { describe, expect, test } from 'bun:test';
import { canAnswerWith, createModels, FIND_LOCAL_MODELS } from './models.mjs';

// Board "First run, nothing connected": whether anything can answer, from /api/providers' list.
describe('whether anything can answer', () => {
  test('a provider signed in or with its key can; one that still needs them cannot; none: nothing can', () => {
    expect(canAnswerWith([{ value: 'ollama', label: 'Ollama (local)' }])).toBe(true);
    expect(canAnswerWith([{ value: 'groq', label: 'Groq — needs GROQ_API_KEY', configured: false }, { value: 'github-copilot', label: 'GitHub Copilot' }])).toBe(true);
    expect(canAnswerWith([{ value: 'groq', label: 'Groq — needs GROQ_API_KEY', configured: false }])).toBe(false);
    expect(canAnswerWith([])).toBe(false);
    expect(canAnswerWith(undefined)).toBe(false);
  });
});

// Break-it APP3: when Golaam itself has stopped, the pickers' lists could not reach it, and the page said
// "Could not list providers: Failed to fetch" and "Could not list Ollama models… Make sure Ollama is running"
// (wrong: Ollama was fine). Now the status pill says Golaam stopped (board H4) and the lists load once it is back.
describe('when the lists cannot reach Golaam', () => {
  const select = () => ({ innerHTML: '', value: '', disabled: false, hidden: false, options: [], appendChild(o) { this.options.push(o); }, addEventListener() {} });
  const page = fetchImpl => {
    const errors = [];
    let gone = 0;
    globalThis.document ??= { createElement: () => ({}) };
    globalThis.localStorage ??= { getItem: () => null, setItem() {} };
    const models = createModels({
      $modelSelect: select(), $modelControl: { hidden: true }, $providerSelect: select(),
      MODEL_KEY: 'm', PROVIDER_KEY: 'p', addError: e => errors.push(e), onSelectionChanged() {},
      onUnreachable: () => { gone++; }, fetchImpl,
    });
    return { models, errors, gone: () => gone };
  };
  const down = async () => { throw new TypeError('Failed to fetch'); };

  test('no red card about providers or Ollama; the page is told Golaam is gone', async () => {
    const { models, errors, gone } = page(down);
    await models.loadProviders();
    await models.loadModels();
    expect(errors).toEqual([]);
    expect(gone()).toBe(2);
  });

  test('once Golaam is back, the missed lists load again; nothing missed, nothing asked', async () => {
    let up = false;
    const asked = [];
    const { models, errors } = page(async url => {
      if (!up) throw new TypeError('Failed to fetch');
      asked.push(url);
      return { json: async () => (url === '/api/providers' ? { providers: [{ value: 'ollama', label: 'Ollama' }], active: 'ollama' } : { models: ['qwen2.5:7b'] }) };
    });
    await models.loadProviders();
    up = true;
    await models.reloadIfMissed();
    expect(asked).toEqual(['/api/providers', '/api/models?provider=ollama']);
    await models.reloadIfMissed();
    expect(asked.length).toBe(2);
    expect(errors).toEqual([]);
  });

  test('Golaam answering with an error is still said (only a Golaam that cannot be reached is quiet)', async () => {
    const { models, errors, gone } = page(async () => ({ json: async () => ({ error: 'Ollama is not running' }) }));
    await models.loadModels();
    expect(errors).toEqual(['Could not list Ollama models: Ollama is not running. Make sure Ollama is running.']);
    expect(gone()).toBe(0);
  });
});

// Found live (2026-12-14): a refused key counted as connected. Now the server lists it as "key refused" and not
// configured; the page must not pick it again just because it was the last choice.
test('a provider whose key was refused is not picked again, even as the last choice; nothing else: nothing can answer', async () => {
  const select = () => ({ innerHTML: '', value: '', options: [], appendChild(o) { this.options.push(o); }, addEventListener() {} });
  globalThis.document ??= { createElement: () => ({}) };
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem: k => (k === 'p' ? 'google' : null), setItem() {} };
  try {
    const answer = providers => async () => ({ ok: true, json: async () => ({ providers, active: providers.find(p => p.configured)?.value ?? providers[0].value }) });
    const run = async providers => {
      const $providerSelect = select();
      let answerable = null;
      const models = createModels({ $modelSelect: select(), $modelControl: { hidden: true }, $providerSelect, MODEL_KEY: 'm', PROVIDER_KEY: 'p', addError() {}, onSelectionChanged() {}, onAnswerable: a => { answerable = a; }, fetchImpl: answer(providers) });
      await models.loadProviders();
      return { picked: $providerSelect.value, answerable };
    };
    const refused = { value: 'google', label: 'Google — key refused', configured: false };
    expect(await run([refused, { value: 'nvidia', label: 'NVIDIA', configured: true }])).toEqual({ picked: 'nvidia', answerable: true });
    expect((await run([refused])).answerable).toBe(false);
  } finally {
    globalThis.localStorage = saved;
  }
});

// Board "models for this computer" (Menu): under each of Ollama's models, how it runs here; a last line opens
// Models for this computer. Another provider's menu has neither.
describe("the model menu's local lines", () => {
  test("Ollama's models carry their fit; the menu its last line; another provider's, none", async () => {
    globalThis.document ??= { createElement: () => ({}) };
    globalThis.localStorage ??= { getItem: () => null, setItem() {} };
    const select = value => ({ innerHTML: '', value, disabled: false, hidden: false, dataset: {}, options: [], appendChild(o) { this.options.push(o); }, addEventListener() {} });
    const $modelSelect = select('');
    const $providerSelect = select('ollama');
    const fits = { 'qwen2.5:7b': { fit: 'fits', words: 'Fits this computer · best here' } };
    const models = createModels({ $modelSelect, $modelControl: { hidden: true }, $providerSelect, MODEL_KEY: 'm', PROVIDER_KEY: 'p', addError() {}, onSelectionChanged() {},
      fetchImpl: async () => ({ json: async () => ({ models: ['qwen2.5:7b', 'mine:latest'], fits }) }) });
    await models.loadModels();
    expect($modelSelect.options.filter(o => o.value).map(o => [o.value, o.dataset?.note ?? null, o.dataset?.fit ?? null])).toEqual([['qwen2.5:7b', 'Fits this computer · best here', 'fits'], ['mine:latest', null, null]]);
    expect($modelSelect.dataset.more).toBe(FIND_LOCAL_MODELS);
    $providerSelect.value = 'groq';
    await models.loadModels();
    expect($modelSelect.dataset.more).toBeUndefined();
  });
});
