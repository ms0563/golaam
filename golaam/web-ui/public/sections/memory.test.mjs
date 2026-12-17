import { describe, expect, test } from 'bun:test';
import { skillRowHtml, waysHtml } from './memory.mjs';

// Board 5.4: Settings › Memory › How you like things done (between About you and Your instructions).
const SKILL = { name: 'cover-letters', title: 'Cover letters', when: 'when writing a cover letter for you', text: 'Under 250 words.\nNo "I am writing to express".', from: 'chat', on: '2026-10-28' };

describe('How you like things done', () => {
  test('each skill: its name, when it is used, where it came from; Change and Forget', () => {
    const html = skillRowHtml(SKILL);
    expect(html).toContain('<span class="memory-fact"><b>Cover letters</b></span>');
    expect(html).toContain('<span class="memory-when">when writing a cover letter for you</span>');
    expect(html).toMatch(/<span class="memory-origin">Learned in chat · [^<]+<\/span>/);
    expect(html).toContain('data-act="edit-skill" data-skill="cover-letters"');
    expect(html).toContain('data-act="forget-skill" data-skill="cover-letters"');
    expect(skillRowHtml({ ...SKILL, from: 'settings' })).toMatch(/Changed here · /);
  });

  test('Forget asks once more; Change opens its words and when it is used', () => {
    expect(skillRowHtml(SKILL, { confirming: true })).toContain('<button type="button" class="btn memory-confirm" data-act="forget-skill-yes" data-skill="cover-letters">Forget it</button>');
    const edit = skillRowHtml(SKILL, { editing: true });
    expect(edit).toContain('<form class="memory-skill-edit" data-skill="cover-letters">');
    expect(edit).toContain('value="when writing a cover letter for you"');
    expect(edit).toContain('>Under 250 words.\nNo &quot;I am writing to express&quot;.</textarea>');
  });

  test('the part: how full it is; nothing yet says how a skill comes; words from a chat shown as words', () => {
    expect(waysHtml({ skills: [SKILL], used: 46, max: 8000 })).toContain('<h4>How you like things done</h4><span class="memory-meta">used when they fit · 1 skill · 46 of 8,000 characters</span>');
    expect(waysHtml({ skills: [], used: 0, max: 8000 })).toContain('Nothing yet. When you correct how Golaam does something for good, it offers to keep it here.');
    expect(waysHtml(undefined)).toContain('Nothing yet');
    expect(skillRowHtml({ ...SKILL, title: '<img src=x onerror=1>' })).not.toContain('<img');
  });
});
