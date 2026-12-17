import { describe, expect, test } from 'bun:test';
import { filterCatalog, howLabel, modelsText } from './provider-picker.mjs';

const entries = [
  { id: 'openai', name: 'OpenAI', popular: true, how: 'key', account: 'chatgpt-plan', keys: [{ name: 'OPENAI_API_KEY' }], models: 53 },
  { id: 'github-copilot', name: 'GitHub Copilot', popular: true, how: 'account', account: 'copilot', keys: [], models: 34 },
  { id: 'cloudflare-workers-ai', name: 'Cloudflare Workers AI', popular: false, how: 'settings', keys: [{ name: 'A' }, { name: 'B' }], models: 27 },
  { id: 'cerebras', name: 'Cerebras', popular: false, how: 'key', keys: [{ name: 'C' }], models: 1 },
];

describe('Add a provider: the list and its search', () => {
  test('nothing typed: Popular, then the rest; words: every match, names or ids, all words', () => {
    expect(filterCatalog(entries).popular.map(e => e.id)).toEqual(['openai', 'github-copilot']);
    expect(filterCatalog(entries).rest.map(e => e.id)).toEqual(['cloudflare-workers-ai', 'cerebras']);
    expect(filterCatalog(entries, 'CLOUD').rest.map(e => e.id)).toEqual(['cloudflare-workers-ai']);
    expect(filterCatalog(entries, 'workers cloud').rest.map(e => e.id)).toEqual(['cloudflare-workers-ai']);
    expect(filterCatalog(entries, 'github-copilot').rest.map(e => e.id)).toEqual(['github-copilot']);
    expect(filterCatalog(entries, 'nothing like it')).toEqual({ popular: [], rest: [] });
  });

  test('how each connects, and the model count, in words', () => {
    expect(entries.map(howLabel)).toEqual(['Sign in or key', 'Sign in', '2 settings', 'Key']);
    expect([modelsText(1), modelsText(390)]).toEqual(['1 model', '390 models']);
  });
});
