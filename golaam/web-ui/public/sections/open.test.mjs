import { describe, expect, test } from 'bun:test';
import { closable, closedHtml, jobsHtml, rowsHtml } from './open.mjs';
import { scheduleCardHtml } from './scheduled.mjs';

// Board "One Golaam: the front desk", step 2: Activity › Open, and a matter followed from a chat.
const row = (over = {}) => ({ kind: 'Dispute', name: 'Deposit dispute', status: 'waiting on Sarah Khan', next: '24 Oct · 3 days', doing: 'reminds you 23 Oct', ref: { type: 'matter', schedule: 's_a_000001' }, ...over });

describe('Activity › Open', () => {
  test('a followed row closes; Job search\'s own rows are only shown (its tracker is its own)', () => {
    expect(closable(row())).toBe(true);
    expect(closable(row({ ref: { type: 'job' } }))).toBe(false);
    const html = rowsHtml([row(), row({ kind: 'Job', name: 'Data analyst, Northwind', ref: { type: 'job' } })]);
    expect(html).toContain('data-follow-close="s_a_000001"');
    expect(html.match(/data-follow-close/g)).toHaveLength(1);
    expect(html).toContain('waiting on Sarah Khan');
  });

  test('jobs: Change and Remove; one being changed is a box with Save and Cancel; none: how to give one', () => {
    const jobs = [{ n: 1, text: 'Your inbox: money, legal, university; nothing else' }, { n: 2, text: 'Taxes <b>' }];
    const html = jobsHtml(jobs);
    expect(html).toContain('data-job-change="1"');
    expect(html).toContain('data-job-remove="2"');
    expect(html).toContain('Taxes &lt;b&gt;');
    expect(jobsHtml(jobs, 2)).toContain('<textarea class="memory-input open-job-text" rows="2" data-job-text>Taxes &lt;b&gt;</textarea>');
    expect(jobsHtml([])).toContain('Give one in any chat');
  });

  test('closed: kept 30 days, each can be reopened; nothing closed: nothing drawn', () => {
    const html = closedHtml([{ name: 'Tax return 2026', status: 'closed', closedAt: new Date(2026, 9, 20).getTime(), ref: { schedule: 's_b_000002' } }]);
    expect(html).toContain('Closed · 1');
    expect(html).toContain('data-follow-reopen="s_b_000002"');
    expect(closedHtml([])).toBe('');
  });

  test('the chat\'s card for a matter followed: following, who it waits on, where it is; closed when closed', () => {
    const s = { id: 's_a_000001', kind: 'schedule', title: 'Deposit dispute', enabled: true, when: '', road: { card: { name: 'Deposit dispute', kind: 'dispute', waiting: 'Sarah Khan', source: 'chat' } } };
    expect(scheduleCardHtml(s)).toContain('waiting on Sarah Khan · in Activity › Open');
    expect(scheduleCardHtml(s)).toContain('>following<');
    expect(scheduleCardHtml({ ...s, enabled: false, road: { ...s.road, closedAt: 1 } })).toContain('>closed<');
  });
});
