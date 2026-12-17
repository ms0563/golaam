import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderMarkdown } from '../chat-format.mjs';
import { readerHtml } from './report-reader.mjs';
import { reportHtml } from './report.mjs';

// Board "Titles, panel, theme" (2026-11-26), item 1: a run's title is the person's own words, and a
// pasted abstract made Activity's row and heading, and Research's opened report (246 px wide, 736 px
// tall), never end. Lists cut to 2 lines; headings to 3 with Show all (long-title.mjs).
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const rule = sel => {
  const at = css.indexOf(`\n${sel} {`);
  return at < 0 ? '' : css.slice(at, css.indexOf('}', at));
};

describe('a long prompt as a title', () => {
  test('a list row and the small activity card show 2 lines, then "…"', () => {
    for (const sel of ['.activity-row-title', '.task-card-title']) {
      expect(rule(sel)).toContain('-webkit-line-clamp: 2');
      expect(rule(sel)).toContain('overflow: hidden');
    }
  });
  test('a heading shows 3 lines until Show all opens it', () => {
    expect(rule('.long-title:not(.is-open)')).toContain('-webkit-line-clamp: 3');
  });
  test("Research's opened report and Activity's heading are long titles", () => {
    const html = readerHtml({ topic: 'A whole pasted abstract', dir: 'C:/r/r1', started: 0 }, '## A\n\nB\n', renderMarkdown, reportHtml);
    expect(html).toContain('class="rr-title long-title" data-long-title="C:/r/r1"');
    const activity = readFileSync(new URL('./activity.mjs', import.meta.url), 'utf8');
    expect(activity.match(/class="activity-detail-title long-title" data-long-title=/g)?.length).toBe(2);
    expect(activity).toContain('fitLongTitles($page, titlesOpen)');
  });
});
