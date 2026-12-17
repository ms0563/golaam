import { describe, expect, test } from 'bun:test';
import { statsPanelHtml } from './stats.mjs';

// Board "Batch 1, drawn", D (D1a: no money): /stats on the page.
const stats = {
  ok: true, chats: 38, messages: 412, tokens: 2_900_000, activeDays: 19,
  models: [{ name: 'nemotron-3-super', share: 61 }, { name: 'gpt-4.1', share: 24 }],
  tools: [{ name: 'webfetch', count: 88 }, { name: 'read', count: 54 }],
  strip: Array.from({ length: 84 }, (_, i) => i % 3 === 0),
};

describe('/stats on the page', () => {
  test('the period chips, the four numbers, the strip, models by share and tools by count; never money', () => {
    const html = statsPanelHtml(stats, '30');
    expect(html).toContain('Your usage');
    expect(html).toContain('<button type="button" class="stats-period is-on" data-period="30" aria-pressed="true">last 30 days</button>');
    expect(html).toContain('data-period="all" aria-pressed="false">all time</button>');
    for (const bit of ['<b>38</b> chats', '<b>412</b> messages', '<b>2.90M</b> tokens', '<b>19</b> active days']) expect(html).toContain(bit);
    expect(html.match(/class="stats-day/g)).toHaveLength(84);
    expect(html.match(/stats-day on/g)).toHaveLength(28);
    expect(html).toContain('nemotron-3-super</span><span class="context-num">61%');
    expect(html).toContain('webfetch</span><span class="context-num">88');
    expect(html).not.toMatch(/\$|spent|cost/i);
    // One is one (seen live: "1 active days").
    expect(statsPanelHtml({ ...stats, chats: 1, messages: 1, activeDays: 1 }, '30')).toContain('<b>1</b> chat</span><span><b>1</b> message</span>');
    expect(statsPanelHtml({ ...stats, chats: 1, messages: 1, activeDays: 1 }, '30')).toContain('<b>1</b> active day</span>');
  });

  test('all time is marked when picked; nothing yet says so; a failure says it in words', () => {
    expect(statsPanelHtml(stats, 'all')).toContain('data-period="all" aria-pressed="true"');
    expect(statsPanelHtml({ ...stats, chats: 0, messages: 0, tokens: 0, activeDays: 0, models: [], tools: [] }, '30')).toContain('Nothing yet in this period.');
    expect(statsPanelHtml({ ok: false, error: 'Golaam could not read your chats: <x>' }, '30')).toContain('Golaam could not read your chats: &lt;x&gt;');
  });
});
