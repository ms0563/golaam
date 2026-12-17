import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { money, spendFormHtml, spendLabel, spendNotice } from './spend.mjs';

// Board "Batch 2, drawn", C (C1a, C2c): the spend warning's words, for both screens.
const names = { openrouter: 'OpenRouter', groq: 'Groq', nvidia: 'NVIDIA' };

describe('the spend warning, in words', () => {
  test('money as people say it', () => {
    expect(money(5)).toBe('$5');
    expect(money(5.5)).toBe('$5.50');
    expect(money(5.123)).toBe('$5.12');
  });
  test('the status bar: only when a provider you pay for spent in this period', () => {
    expect(spendLabel({ on: true, spent: 5.12, amount: 5, period: 'day', providers: ['openrouter'] })).toBe('$5.12 of $5 today');
    expect(spendLabel({ on: true, spent: 12, amount: 50, period: 'month', providers: ['groq'] })).toBe('$12 of $50 this month');
    expect(spendLabel({ on: true, spent: 0, amount: 5, period: 'day', providers: [] })).toBeNull();
    expect(spendLabel({ on: false })).toBeNull();
  });
  test("the notice, once past it: the board's sentence", () => {
    expect(spendNotice({ on: true, spent: 5.12, amount: 5, period: 'day', over: true, providers: ['openrouter'] }, names)).toBe('You have spent about $5.12 today on OpenRouter, past your $5 a day.');
    expect(spendNotice({ on: true, spent: 60, amount: 50, period: 'month', over: true, providers: ['openrouter', 'groq'] }, names)).toBe('You have spent about $60 this month on OpenRouter and Groq, past your $50 a month.');
    expect(spendNotice({ on: true, spent: 1, amount: 5, period: 'day', over: false, providers: ['groq'] }, names)).toBeNull();
  });
});

describe('Settings › Usage: the form', () => {
  test('the amount, a day or a month, a tick per provider you might pay for; off until one is ticked', () => {
    const html = spendFormHtml({ settings: { amount: 5, period: 'day', providers: ['openrouter'] }, providers: [{ id: 'openrouter', name: 'OpenRouter' }, { id: 'nvidia', name: 'NVIDIA' }] }, escapeHtml);
    expect(html).toContain('Spend warning');
    expect(html).toContain('id="spend-amount" type="number" min="0.01" step="0.01" value="5"');
    expect(html).toContain('<option value="day" selected>a day</option>');
    expect(html).toContain('<input type="checkbox" class="spend-provider" value="openrouter" checked> OpenRouter');
    expect(html).toContain('<input type="checkbox" class="spend-provider" value="nvidia"> NVIDIA');
    expect(html).toContain('Off until you tick one.');
  });
});
