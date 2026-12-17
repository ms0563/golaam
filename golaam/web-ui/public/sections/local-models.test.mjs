import { describe, expect, test } from 'bun:test';
import { filterModels, pullWords, shownVersion } from './local-models.mjs';

// Rows as routes/local-models.mjs libraryView gives them (the laptop's fits).
const v = (tag, bytes, fit) => ({ tag, id: `x:${tag}`, bytes, size: '', fit, speed: null, installed: false });
const MODELS = [
  { name: 'qwen2.5', description: 'All-rounder', capabilities: ['tools'], coding: false, pulls: 30, updated: 'Sep 1, 2026 1:00 PM UTC', works: true, offered: '7b', versions: [v('3b', 1.9e9, 'fits'), v('7b', 4.7e9, 'fits'), v('14b', 9e9, 'runs')] },
  { name: 'gpt-oss', description: "OpenAI's open model", capabilities: ['tools', 'thinking'], coding: false, pulls: 9, updated: 'Dec 1, 2026 1:00 PM UTC', works: true, offered: '20b', versions: [v('20b', 14e9, 'runs')] },
  { name: 'qwen2.5-coder', description: 'For code', capabilities: ['tools'], coding: true, pulls: 10, updated: 'Jan 1, 2025 1:00 PM UTC', works: true, offered: '7b', versions: [v('7b', 4.7e9, 'fits')] },
  { name: 'llama3.1', description: "Meta's", capabilities: ['tools'], coding: false, pulls: 120, updated: 'Nov 30, 2024 1:00 PM UTC', works: true, offered: '8b', versions: [v('8b', 4.9e9, 'fits'), v('70b', 43e9, 'too-big')] },
  { name: 'gemma3', description: 'Sees pictures', capabilities: ['vision'], coding: false, pulls: 50, updated: 'Oct 1, 2026 1:00 PM UTC', works: false, offered: '4b', versions: [v('4b', 3.3e9, 'fits')] },
];
const names = r => r.rows.map(m => m.name);
const NOW = Date.parse('2026-12-16T00:00:00Z');

describe('Models for this computer: the list', () => {
  test('at first: only those that work with Golaam, what fits first, then the most used; the others counted', () => {
    const r = filterModels(MODELS, { now: NOW });
    expect(names(r)).toEqual(['llama3.1', 'qwen2.5', 'qwen2.5-coder', 'gpt-oss']);
    expect(r.hidden).toBe(1);
    // "Show them": all, those that cannot use Golaam's tools after.
    const all = filterModels(MODELS, { works: false, now: NOW });
    expect(names(all).at(-1)).toBe('gemma3');
    expect(all.hidden).toBe(0);
  });

  test('a search reads the name and what it is; a kind narrows', () => {
    expect(names(filterModels(MODELS, { search: 'open model', now: NOW }))).toEqual(['gpt-oss']);
    expect(names(filterModels(MODELS, { search: 'QWEN coder', now: NOW }))).toEqual(['qwen2.5-coder']);
    expect(names(filterModels(MODELS, { kind: 'coding', now: NOW }))).toEqual(['qwen2.5-coder']);
    expect(names(filterModels(MODELS, { kind: 'thinking', now: NOW }))).toEqual(['gpt-oss']);
    expect(names(filterModels(MODELS, { kind: 'vision', works: false, now: NOW }))).toEqual(['gemma3']);
    expect(names(filterModels(MODELS, { kind: 'everyday', now: NOW }))).not.toContain('qwen2.5-coder');
  });

  test('Popular now: changed in the last half year, most used first; the sorts', () => {
    expect(names(filterModels(MODELS, { popular: true, now: NOW }))).toEqual(['qwen2.5', 'gpt-oss']);
    expect(names(filterModels(MODELS, { sort: 'used', now: NOW }))).toEqual(['llama3.1', 'qwen2.5', 'qwen2.5-coder', 'gpt-oss']);
    expect(names(filterModels(MODELS, { sort: 'new', now: NOW }))[0]).toBe('gpt-oss');
    expect(names(filterModels(MODELS, { sort: 'small', now: NOW }))[0]).toBe('qwen2.5');
  });

  test('a size picked in a row is the one it shows (and sorts by)', () => {
    expect(shownVersion(MODELS[0]).tag).toBe('7b');
    expect(shownVersion(MODELS[0], { 'qwen2.5': '14b' }).fit).toBe('runs');
    expect(shownVersion(MODELS[0], { 'qwen2.5': 'nope' }).tag).toBe('7b');
    const r = filterModels(MODELS, { picked: { 'qwen2.5': '14b', 'llama3.1': '70b' }, now: NOW });
    expect(names(r)).toEqual(['qwen2.5-coder', 'qwen2.5', 'gpt-oss', 'llama3.1']);
  });

  test('a download in words', () => {
    expect(pullWords({ total: 0, completed: 0 })).toBe('Starting…');
    expect(pullWords({ total: 4.9e9, completed: 1.9e9 })).toBe('1.9 of 4.9 GB');
    expect(pullWords({ total: 4.9e9, completed: 1.9e9 }, 1.67e7)).toBe('1.9 of 4.9 GB · about 3 min left');
    expect(pullWords({ total: 43e9, completed: 1e8 }, 1e9)).toBe('0.1 of 43 GB · about 1 min left');
  });
});
