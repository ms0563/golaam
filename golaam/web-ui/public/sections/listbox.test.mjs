// Golaam's own dropdown list (one look, board 4): the parts that need no page.
// Opening, picking and following the select are covered by the page probe.
import { describe, expect, test } from 'bun:test';
import { filterOptions, stepIndex, typeaheadIndex, shownRows } from './listbox.mjs';

const rows = [
  { value: 'anthropic', label: 'Anthropic (Claude)' },
  { value: 'copilot', label: 'GitHub Copilot', disabled: true },
  { value: 'chatgptweb', label: 'ChatGPT Web' },
  { value: 'cloud:openrouter', label: 'OpenRouter' },
  { value: 'cloud:nvidia', label: 'NVIDIA NIM' },
];

describe('a long list: the search box', () => {
  test('every word typed must appear, in the label or the value, in any order, any case', () => {
    expect(filterOptions(rows, 'open').map(r => r.value)).toEqual(['cloud:openrouter']);
    expect(filterOptions(rows, 'CLOUD nim').map(r => r.value)).toEqual(['cloud:nvidia']);
    expect(filterOptions(rows, 'web chat').map(r => r.value)).toEqual(['chatgptweb']);
    expect(filterOptions(rows, '')).toBe(rows);
    expect(filterOptions(rows, 'nothing like this')).toEqual([]);
  });
});

describe('the keyboard', () => {
  test('the arrows skip what cannot be chosen and stop at either end', () => {
    expect(stepIndex(rows, 0, 1)).toBe(2);
    expect(stepIndex(rows, 2, -1)).toBe(0);
    expect(stepIndex(rows, 4, 1)).toBe(4);
    expect(stepIndex(rows, 0, -1)).toBe(0);
    expect(stepIndex(rows, -1, 1)).toBe(0);
  });
  test('typing jumps to a match after the current one, as a select does, never to one that cannot be chosen', () => {
    expect(typeaheadIndex(rows, 'o', -1)).toBe(3);
    expect(typeaheadIndex(rows, 'ch', 0)).toBe(2);
    expect(typeaheadIndex(rows, 'g', 0)).toBe(-1);
    expect(typeaheadIndex(rows, 'a', 0)).toBe(0);
  });
});

// The model menu's last line (board "models for this computer", Menu): after the rows a search keeps, always.
test("a list's last line: after the rows kept, whatever is typed; none without data-more", () => {
  const rows = [{ value: 'a', label: 'qwen2.5:7b' }, { value: 'b', label: 'gpt-oss:20b' }];
  expect(shownRows(rows, 'qwen', 'Find models for this computer…').map(r => r.label)).toEqual(['qwen2.5:7b', 'Find models for this computer…']);
  expect(shownRows(rows, 'zzz', 'Find…').map(r => r.more ?? false)).toEqual([true]);
  expect(shownRows(rows, '', '')).toEqual(rows);
});
