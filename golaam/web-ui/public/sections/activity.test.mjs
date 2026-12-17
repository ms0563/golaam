// Activity's words and numbers, as the artboards write them.
import { describe, expect, test } from 'bun:test';
import { dayLabel, expiryText, filesMade, reviewPreview, summaryParts, taskStep, taskState, trailHtml, wherePath, workLine } from './activity.mjs';

describe('the pill and card headline', () => {
  test('"2 working · 1 needs you", the second in the accent', () => {
    expect(summaryParts({ items: [], counts: { working: 2, needsYou: 1 } })).toEqual([
      { text: '2 working' }, { text: '1 needs you', accent: true },
    ]);
  });
  test('a phone chat answering says "replying on Telegram", with its dots, and is not counted as working', () => {
    const chat = { kind: 'chat', chatTurn: true, status: 'working' };
    expect(summaryParts({ items: [chat, { status: 'working' }], counts: { working: 2, needsYou: 0 } })).toEqual([
      { text: '1 working' }, { text: 'replying on Telegram', accent: true, live: true },
    ]);
    expect(summaryParts({ items: [chat], counts: { working: 1, needsYou: 0 } })).toEqual([{ text: 'replying on Telegram', accent: true, live: true }]);
  });
  test('with nothing going, nothing: the card says it is quiet (board 15)', () => {
    expect(summaryParts({ items: [{ status: 'done' }, { status: 'failed' }], counts: { working: 0, needsYou: 0 } })).toEqual([]);
  });
});

describe('a row under Working (board 15)', () => {
  test('counted steps: a bar that fills, and what it is doing now', () => {
    expect(workLine({ kind: 'task', title: 'Draft applications', status: 'needs_you', stage: 'Ranking 40 postings against your CV', progress: { done: 2, total: 5, current: 'Ranking' } }))
      .toMatchObject({ title: 'Draft applications', meta: '3/5', counted: true, percent: 50, doing: 'Ranking 40 postings against your CV', moving: false });
  });
  test('nothing to count: the line moves, never an empty bar', () => {
    expect(workLine({ kind: 'task', title: 'Clean photos', status: 'working', stage: 'Removing the background of photo 7' }))
      .toMatchObject({ meta: '', counted: false, moving: true, doing: 'Removing the background of photo 7' });
  });
  test('a phone chat: its question, "on Telegram", and what it is reading', () => {
    expect(workLine({ kind: 'chat', title: 'Telegram · Top 3 on Hacker News?', status: 'working', stage: 'Reading news.ycombinator.com' }))
      .toMatchObject({ title: 'Top 3 on Hacker News?', meta: 'on Telegram', phone: true, moving: true });
  });
  test('Research says its step in words; waiting work does not move', () => {
    expect(workLine({ kind: 'research', title: 'Research: laptops', status: 'working', stage: 'reading 5 of 14' }).doing).toBe('Reading 5 of 14');
    expect(workLine({ kind: 'task', title: 'T', status: 'queued' })).toMatchObject({ meta: 'waiting', doing: 'Waiting its turn', moving: false });
  });
});

describe('a task\'s progress', () => {
  const working = progress => ({ status: 'working', progress });
  test('"step 3 of 5" is the one it is on, after the two it finished', () => {
    const task = working({ done: 2, total: 5, current: 'Ranking 40 postings against your CV' });
    expect(taskState(task)).toBe('Working · step 3 of 5');
    expect(taskStep(task)).toEqual({ step: 3, total: 5, percent: 50 });
  });
  test('no to-do list: only that it is working', () => {
    expect(taskState(working(null))).toBe('Working');
    expect(taskStep(working(null)).total).toBe(0);
  });
  test('every other state in words', () => {
    expect(['queued', 'needs_you', 'done', 'failed', 'stopped'].map(status => taskState({ status }))).toEqual([
      'Waiting to start', 'Needs you', 'Done', 'Did not finish', 'Stopped',
    ]);
  });
});

describe('One last look', () => {
  test('when it gives up: tomorrow, or today, with the time', () => {
    const now = new Date(2026, 8, 23, 22, 47).getTime();
    expect(expiryText(now + 24 * 60 * 60_000, now)).toMatch(/^Waits until tomorrow, .*10:47.*PM, then it is declined\.$/);
    expect(expiryText(now + 60_000, now)).toMatch(/^Waits until today, /);
  });

  test('a file to write: its first lines, then how much more', () => {
    const preview = reviewPreview({ toolName: 'Write', input: { content: 'Dear Hiring Team at Acme,\n\nI build backend systems.\n\nPara three.\n\nPara four.' } });
    expect(preview.label).toBe('What it will write · first lines');
    expect(preview.text.split('\n')).toEqual(['Dear Hiring Team at Acme,', 'I build backend systems.', expect.stringMatching(/^\[2 more lines · \d+ bytes\]$/)]);
    expect(preview.editable).toBe('content');
  });

  test('a command: all of it, and it can be edited', () => {
    expect(reviewPreview({ toolName: 'Bash', input: { command: 'npm test' } })).toMatchObject({ label: 'What it will run', text: 'npm test', editable: 'command' });
  });

  test('a web page: the address is the where, and there is nothing else to show', () => {
    expect(reviewPreview({ toolName: 'WebFetch', input: { url: 'https://x.test' } }).text).toBe('');
  });

  test('paths: inside the task\'s folder from there, otherwise from ~', () => {
    expect(wherePath('C:\\Users\\me\\Golaam\\applications\\acme.md', 'C:\\Users\\me\\Golaam', 'C:\\Users\\me')).toBe('applications/acme.md');
    expect(wherePath('C:\\Users\\me\\Documents\\x.md', 'C:\\Users\\me\\Golaam', 'C:\\Users\\me')).toBe('~/Documents/x.md');
  });
});

describe('the Activity page', () => {
  test('days: today, yesterday, then the date', () => {
    const now = new Date(2026, 8, 23, 15).getTime();
    expect(dayLabel(now - 60_000, now)).toBe('Today');
    expect(dayLabel(now - 24 * 60 * 60_000, now)).toBe('Yesterday');
    expect(dayLabel(now - 3 * 24 * 60 * 60_000, now)).not.toMatch(/Today|Yesterday/);
  });

  test('files it made: every approved save or change, once, and nothing declined', () => {
    const item = { decisions: [
      { decision: 'approve', kind: 'write', where: 'C:/w/a.md' },
      { decision: 'approve', kind: 'edit', where: 'C:/w/a.md' },
      { decision: 'decline', kind: 'write', where: 'C:/w/b.md' },
      { decision: 'approve', kind: 'command', where: '' },
      { decision: 'approve', kind: 'write', where: 'C:/w/c.md', auto: true },
    ] };
    expect(filesMade(item)).toEqual(['C:/w/a.md', 'C:/w/c.md']);
  });

  test('a Research run says so while it works', () => {
    expect(taskState({ kind: 'research', status: 'working' })).toBe('Researching');
  });
});

describe("a Studio render", () => {
  test('shows how far it is, from its own length', () => {
    const render = { kind: 'render', status: 'working', percent: 40 };
    expect(taskState(render)).toBe('Rendering');
    expect(taskStep(render)).toEqual({ step: 0, total: 0, percent: 40 });
  });
});

describe('a chat deleted in Chats (board 26 B)', () => {
  test('its row says so, with its messages; one still there reads as before', () => {
    expect(taskState({ kind: 'chat', status: 'done', messages: 2, chatGone: true })).toBe('Chat deleted · 2 messages');
    expect(taskState({ kind: 'chat', status: 'done', messages: 1, chatGone: true })).toBe('Chat deleted · 1 message');
    expect(taskState({ kind: 'chat', status: 'done', messages: 2 })).toBe('Telegram chat · 2 messages');
  });
});

// Board "What Golaam did while you were away" (5.1): what a run nobody watched changed, each with its Undo.
describe('what a run changed', () => {
  const item = {
    id: 't_mh2abc_a1b2c3', cwd: 'C:/Users/me/Golaam',
    trail: [
      { n: 1, kind: 'file-new', title: 'Saved a new file', where: 'C:/Users/me/Golaam/summary.md', undo: 'can' },
      { n: 2, kind: 'file-changed', title: 'Changed a file', where: 'C:/Users/me/Documents/budget.xlsx', undo: 'done' },
      { n: 3, kind: 'draft', title: 'Drafted an email', where: 'to sarah@x.example · in your Drafts, not sent', undo: 'kept' },
      { n: 4, kind: 'command', title: 'Ran a command', where: 'python sort.py', undo: 'never' },
      { n: 5, kind: 'memory', title: 'Kept in memory', where: 'Likes <b>tea</b>', undo: 'old' },
    ],
  };
  test('each change, where, and what Undo can do; the folder it worked in, short; Undo all when any can be', () => {
    const html = trailHtml(item, { home: 'C:/Users/me' });
    expect(html).toContain('What it changed · 5 changes');
    expect(html).toContain('summary.md');
    expect(html).toContain('~/Documents/budget.xlsx');
    expect(html).toContain('data-trail-undo="1"');
    expect(html).toContain('undone');
    expect(html).toContain('kept in Drafts');
    expect(html).toContain('can’t be undone');
    expect(html).toContain('too old to undo');
    expect(html).toContain('Likes &lt;b&gt;tea&lt;/b&gt;');
    expect(html).toContain('data-trail-all');
    expect(html).not.toContain('data-trail-undo="2"');
  });
  test('a file changed since: its question in place; Undo all asks once with how many', () => {
    expect(trailHtml(item, { home: 'C:/Users/me', asking: { n: 1, text: 'summary.md changed after this run. Take it away anyway?' } }))
      .toContain('summary.md changed after this run. Take it away anyway?');
    const all = trailHtml(item, { home: 'C:/Users/me', asking: { all: true } });
    expect(all).toContain('Undo 1 change that can be undone?');
    expect(all).toContain('data-trail-all-yes');
  });
  test('nothing changed: nothing drawn', () => {
    expect(trailHtml({ id: 't', trail: [] }, {})).toBe('');
    expect(trailHtml({ id: 't' }, {})).toBe('');
  });
});
