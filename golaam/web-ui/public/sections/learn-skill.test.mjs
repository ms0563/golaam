import { describe, expect, test } from 'bun:test';
import { learnCardHtml, learnDoneLine } from './learn-skill.mjs';

// Board 5.4 (L2a, L3a): the chat's card for a skill to keep: its exact words, Keep it / Change it / Not now.
const INPUT = { title: 'Cover letters', when: 'when writing a cover letter for the user', text: 'Under 250 words.\nNever "I am writing to express".' };

describe('"Learn this for next time?"', () => {
  test('its name, when it is used, every word; Keep it, Change it, Not now; never "Always"', () => {
    const html = learnCardHtml(INPUT);
    expect(html).toContain('<b class="perm-card-title">Learn this for next time?</b>');
    expect(html).toContain('<dt>Skill</dt><dd>Cover letters</dd><dt>When</dt><dd>when writing a cover letter for the user</dd>');
    expect(html).toContain('<div class="perm-card-mailbody">Under 250 words.\nNever &quot;I am writing to express&quot;.</div>');
    const buttons = [...html.matchAll(/<button class="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(m => [m[1], m[2]]);
    expect(buttons).toEqual([['btn perm-no', 'Not now'], ['btn perm-change', 'Change it'], ['btn primary perm-yes', 'Keep it']]);
    expect(html).not.toContain('Always');
    expect(html).toContain('Esc</span> says not now · ');
  });

  test('improving one (L3a): what it was, then what it will be', () => {
    const html = learnCardHtml({ ...INPUT, before: 'Under 300 words.' });
    expect(html).toContain('<b class="perm-card-title">Improve how Golaam does this?</b>');
    expect(html).toContain('<dt>Was</dt><dd class="perm-card-was">Under 300 words.</dd>');
  });

  test('words from a chat are shown as words, never as the page; once answered, one line', () => {
    expect(learnCardHtml({ ...INPUT, title: '<img src=x onerror=1>' })).not.toContain('<img');
    expect(learnDoneLine('allow', INPUT)).toBe('Learned: Cover letters');
    expect(learnDoneLine('deny', INPUT)).toBe('Not kept: Cover letters');
    expect(learnDoneLine('change', INPUT)).toBe('Not kept yet: say what to change');
  });
});
