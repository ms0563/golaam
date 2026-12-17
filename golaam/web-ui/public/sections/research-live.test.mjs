import { describe, expect, test } from 'bun:test';
import { editOutline, liveHead, liveHtml, liveLines, liveStatus, liveSummary, outlineDraft, sourceNote, steerAsking } from './research-live.mjs';

// Board "Research live card" (L1a six then "+ N more"; L2a left-out sources shown, greyed).
const src = (n, state, extra = {}) => ({ url: `https://www.site${n}.example/p`, title: `Page ${n}`, state, at: n, ...extra });
const live = {
  depth: 'proper', round: 2, of: 8,
  sources: [
    src(12, 'reading'),
    src(11, 'read'),
    src(10, 'unread'),
    src(9, 'out', { kind: 'company', trust: 'weak' }),
    src(8, 'noted', { kind: 'video', trust: 'fair', via: 'Reach (ytdlp)' }),
    ...[7, 6, 5, 4, 3, 2, 1].map(n => src(n, 'noted', { kind: 'official', trust: n % 2 ? 'strong' : 'weak' })),
  ],
};

describe('the live card', () => {
  test('the round on Proper, "quick" on Quick', () => {
    expect(liveHead(live)).toBe('round 2 of up to 8');
    expect(liveHead({ depth: 'quick', round: 1, of: 1, sources: [] })).toBe('quick');
  });
  test('what it reads now; what it judged, newest first; how many read, left out, not read', () => {
    const s = liveSummary(live);
    expect(s.reading).toBe('site12.example — Page 12 · site11.example — Page 11');
    expect(s.done.map(x => x.title).slice(0, 3)).toEqual(['Page 10', 'Page 9', 'Page 8']);
    expect(s.counts).toBe('9 read · 1 left out · 1 could not be read');
  });
  test('what it reads now: three named, the rest counted (on Proper up to 16 wait for their notes at once)', () => {
    const many = { ...live, sources: [1, 2, 3, 4, 5].map(n => src(n, 'read')) };
    expect(liveSummary(many).reading).toBe('site5.example — Page 5 · site4.example — Page 4 · site3.example — Page 3 · and 2 more');
  });
  test("each source's note: kind and trust, a video read by its words, left out, not read", () => {
    expect(sourceNote(live.sources[4])).toBe('video, fair · read its words');
    expect(sourceNote(live.sources[5])).toBe('official, strong');
    expect(sourceNote(live.sources[3])).toBe('not about the question, left out');
    expect(sourceNote(live.sources[2])).toBe('could not be read, its search snippet kept');
    expect(sourceNote(live.sources[3], true)).toBe('left out');
    expect(sourceNote(live.sources[2], true)).toBe('not read, snippet kept');
  });
  test('on the page: six, then "+ N more"; all when opened; a left-out source greyed, by its own class', () => {
    const html = liveHtml(live);
    expect(html).toContain('Reading now: site12.example — Page 12');
    expect((html.match(/class="live-src /g) ?? []).length).toBe(6);
    expect(html).toContain('data-live-more>+ 4 more</button>');
    expect(html).toContain('live-src is-out');
    expect(html).toContain('live-src is-unread');
    expect(html).toContain('9 read · 1 left out · 1 could not be read');
    expect((liveHtml(live, { all: true }).match(/class="live-src /g) ?? []).length).toBe(10);
    expect(liveHtml({ depth: 'quick', round: 1, of: 1, sources: [{ url: 'https://x.example', title: '<b>', state: 'noted', at: 1 }] })).toContain('&lt;b&gt;');
  });
  test('in the terminal: the same words as lines, the dot by kind, the rest on the page', () => {
    const lines = liveLines(live);
    expect(lines[0]).toEqual({ kind: 'dim', text: 'Reading now: site12.example — Page 12 · site11.example — Page 11' });
    expect(lines.filter(l => l.kind.startsWith('src-')).map(l => l.kind)).toEqual(['src-unread', 'src-out', 'src-fair', 'src-strong', 'src-weak', 'src-strong']);
    expect(lines.find(l => l.kind === 'src-out')).toEqual({ kind: 'src-out', text: 'site9.example — Page 9', note: '· left out' });
    expect(lines.map(l => l.text)).toContain('+ 4 more on the page (ctrl+o)');
    expect(lines.at(-1)).toEqual({ kind: 'dim', text: '9 read · 1 left out · 1 could not be read' });
  });
});

// Board "Research with your own sources": yours, marked; a file by its name; read in parts; off the question but kept.
describe('your own sources on the live card', () => {
  const card = { depth: 'quick', round: 1, of: 1, sources: [
    { url: 'file:battery-notes.pdf', title: 'battery-notes.pdf', state: 'noted', own: 'file', parts: 3, kind: 'reference', trust: 'strong', at: 3 },
    { url: 'https://www.nature.com/a', title: 'Plating', state: 'noted', own: 'link', kind: 'primary research', trust: 'strong', at: 2 },
    { url: 'file:old-notes.txt', title: 'old-notes.txt', state: 'noted', own: 'file', offTopic: true, kind: 'other', trust: 'weak', at: 1 },
  ] };
  test('marked as yours; a file by its name; how many parts; one that looked off the question still there', () => {
    const html = liveHtml(card);
    expect(html).toContain('battery-notes.pdf <span class="live-yours">· yours</span> <span class="live-note">· read in 3 parts · reference, strong</span>');
    expect(html).toContain('nature.com — Plating <span class="live-yours">· yours</span>');
    expect(html).toContain('old-notes.txt <span class="live-yours">· yours</span> <span class="live-note">· looked off the question, kept</span>');
    expect(liveSummary(card).counts).toBe('3 read · 3 of them yours');
    expect(liveLines(card)).toContainEqual({ kind: 'src-strong', text: 'battery-notes.pdf', note: '· yours · read in 3 parts · reference, strong' });
  });
});

// Board "Narrow a research".
describe('a narrowed run on the live card', () => {
  test('its head says how it is narrowed; a source too old is greyed and says so; one with no date says that', () => {
    expect(liveHead({ depth: 'proper', round: 2, of: 8, narrow: { lastYear: true, place: 'Bangladesh' }, sources: [] })).toBe('round 2 of up to 8 · last year · Bangladesh');
    expect(liveHead({ depth: 'quick', round: 1, of: 1, narrow: { academic: true }, sources: [] })).toBe('quick · academic');
    const old = { url: 'https://scholars4dev.com/x', title: 'Erasmus 2023', state: 'out', old: true, kind: 'blog', trust: 'weak', at: 2 };
    const undated = { url: 'https://example.org/y', title: 'Y', state: 'noted', dateUnknown: true, kind: 'news', trust: 'fair', at: 1 };
    expect(sourceNote(old)).toBe('older than a year, left out');
    expect(sourceNote(undated)).toBe('news, fair · date unknown');
    expect(liveHtml({ depth: 'quick', round: 1, of: 1, sources: [old] })).toContain('live-src is-out');
    expect(sourceNote(old, true)).toBe('older than a year');
  });
});

// Board "Steer a research run" (T1a, T2a, T3a).
describe('steering, on the live card', () => {
  const card = { depth: 'proper', round: 2, of: 8, asked: [], sources: [
    { url: 'https://www.nature.com/a', title: 'Plating', state: 'noted', kind: 'primary research', trust: 'strong', at: 3 },
    { url: 'https://blog.example.com/m', title: 'Myths', state: 'noted', kind: 'blog', trust: 'weak', at: 2 },
    { url: 'https://shop.example.com/x', title: 'Cases', state: 'skipped', at: 1 },
  ] };
  const steer = { more: ['battery cold weather'], skip: ['blog.example.com', 'shop.example.com'], write: false, stop: false };

  test('a site you skipped: greyed, "skipped by you", counted apart; what you asked, until it is searched', () => {
    const html = liveHtml(card, { id: 'r1', steer });
    expect(html).toContain('data-live-id="r1"');
    expect(html).toContain('blog.example.com — Myths <span class="live-note">· skipped by you</span>');
    expect((html.match(/live-src is-out/g) ?? []).length).toBe(2);
    expect(html).toContain('<p class="live-you">You asked it to also look at: battery cold weather</p>');
    expect(liveSummary(card, steer).counts).toBe('1 read · 2 skipped by you');
    expect(liveHtml({ ...card, asked: ['battery cold weather'] }, { id: 'r1', steer })).not.toContain('You asked it to also look at');
  });
  test('the four buttons; write it now leaves only Stop; stopping, none', () => {
    const html = liveHtml(card, { id: 'r1', steer });
    for (const how of ['more', 'skip', 'write', 'stop']) expect(html).toContain(`data-steer="${how}"`);
    const writing = liveHtml(card, { id: 'r1', steer: { ...steer, write: true } });
    expect(writing).toContain('Writing the report now (you asked).');
    expect(writing).not.toContain('data-steer="more"');
    expect(writing).toContain('data-steer="stop"');
    const stopping = liveHtml(card, { id: 'r1', steer: { ...steer, stop: true } });
    expect(stopping).toContain('Stopping (you asked).');
    expect(stopping).not.toContain('data-steer=');
  });
  test('what each asks, in the card: the words box; the sites not skipped yet; the stop question', () => {
    steerAsking.set('r1', 'more');
    expect(liveHtml(card, { id: 'r1', steer })).toContain('What else should it look at?');
    steerAsking.set('r1', 'skip');
    const skip = liveHtml(card, { id: 'r1', steer });
    expect(skip).toContain('data-steer-site="nature.com"');
    expect(skip).not.toContain('data-steer-site="blog.example.com"');
    steerAsking.set('r1', 'stop');
    expect(liveHtml(card, { id: 'r1', steer })).toContain('Stop it? No report is written; what it read stays in its card.');
    steerAsking.delete('r1');
  });
  test('in the terminal: the same, as lines', () => {
    const lines = liveLines(card, steer);
    expect(lines).toContainEqual({ kind: 'src-out', text: 'blog.example.com — Myths', note: '· skipped by you' });
    expect(lines).toContainEqual({ kind: 'you', text: 'You asked it to also look at: battery cold weather' });
  });
});

// Board "Literature review": the card says it is a review; each paper whether two databases know it.
describe('a literature review on the live card', () => {
  const paper = (n, confirmed) => ({ url: `https://www.journal${n}.example/p`, title: `Paper ${n}`, state: 'noted', at: n, kind: 'review', trust: 'strong', confirmed });
  const review = { depth: 'proper', round: 1, of: 8, kind: 'review', narrow: { lastYear: true, academic: true }, sources: [paper(1, true), paper(2, false), paper(3, true)] };
  test('its head; "✓ confirmed" or "not confirmed" on each paper; the counts', () => {
    expect(liveHead(review)).toBe('literature review · round 1 of up to 8 · academic · last year');
    expect(liveSummary(review).counts).toBe('3 read · 2 confirmed · 1 not confirmed');
    const html = liveHtml(review);
    expect(html).toContain('<span class="live-note">· review, strong</span> <span class="live-ok">✓ confirmed</span>');
    expect(html).toContain('<span class="live-note">· review, strong</span> <span class="live-no">not confirmed</span>');
    expect(liveLines(review)).toContainEqual({ kind: 'src-strong', text: 'journal2.example — Paper 2', note: '· review, strong · not confirmed' });
    // A paper by its journal, as the board draws it ("Energies — …"); one without, by its site.
    expect(liveHtml({ ...review, sources: [{ ...paper(1, true), venue: 'Energies' }] })).toContain('Energies — Paper 1');
  });
  test('a report says none of it', () => {
    expect(liveHead({ ...review, kind: undefined, sources: [] })).toBe('round 1 of up to 8 · last year · academic');
    expect(liveHtml({ ...review, kind: undefined, sources: [paper(1)] })).not.toContain('confirmed');
  });
});

// Board "Paper draft": the card says where a paper is; its outline waits in the card to be changed and approved.
describe('a paper draft on the live card', () => {
  const outline = { title: 'Ageing in lithium-ion batteries', sections: [{ title: 'Introduction', covers: 'why it matters', papers: [] }, { title: 'Chemical ageing', covers: 'SEI growth', papers: [1, 2] }, { title: 'Conclusion', covers: 'what is known', papers: [] }] };
  const paper = (n, confirmed) => ({ url: `https://www.journal${n}.example/p`, title: `Paper ${n}`, state: 'noted', at: n, kind: 'review', trust: 'strong', confirmed });
  const base = { depth: 'proper', round: 1, of: 8, kind: 'paper', style: 'apa', narrow: { academic: true }, sources: [paper(1, true), paper(2, false)] };
  const waiting = { ...base, outline, from: [[], ['Menye 2025', "O'Kane 2022"], []], waiting: true };
  const writing = { ...base, outline, waiting: false, sections: [{ n: 1, of: 3, title: 'Introduction', state: 'done', words: 640, cited: 0 }, { n: 2, of: 3, title: 'Chemical ageing', state: 'writing' }] };
  test('its head: researching, the outline waiting, writing a section, the end', () => {
    expect(liveHead(base)).toBe('paper draft · round 1 of up to 8 · academic');
    expect(liveHead(waiting)).toBe('paper draft · outline ready · waiting for you');
    expect(liveHead(writing)).toBe('paper draft · writing 2 of 3');
    expect(liveHead({ ...writing, sections: [{ n: 1, of: 1, title: 'A', state: 'done' }] })).toBe('paper draft · the abstract and the citation check');
    // In Research: "researching" while it reads; the outline and the writing say it themselves.
    expect(liveStatus(base)).toBe('paper draft · round 1 of up to 8 · academic · researching');
    expect(liveStatus(waiting)).toBe('paper draft · outline ready · waiting for you');
  });
  test('the outline in the card: its title, each section to type over, its papers, ↑ and ×, + A section, the counts, Write it and Stop', () => {
    const html = liveHtml(waiting, { id: 'run1' });
    expect(html).toContain('<p class="live-outline-title">Ageing in lithium-ion batteries</p>');
    expect(html).toContain('value="Chemical ageing"');
    expect(html).toContain('value="SEI growth"');
    expect(html).toContain('from 2 papers: Menye 2025, O&#039;Kane 2022');
    expect(html).toContain('data-outline-up="1"');
    expect(html).toContain('data-outline-x="2"');
    expect(html).toContain('+ A section');
    expect(html).toContain('2 papers read · 1 confirmed · 1 not confirmed · References: APA · the abstract is written last');
    expect(html).toContain('data-outline-write>Write it</button>');
    expect(html).not.toContain('Also look at');
    expect(html).not.toContain('live-src');
  });
  test('your changes, kept across the card being drawn again: typed over, moved up, removed, added', () => {
    expect(outlineDraft('run2', waiting)).toEqual(outline);
    editOutline('run2', waiting, { title: [1, 'Chemistry'] });
    editOutline('run2', waiting, { up: 2 });
    editOutline('run2', waiting, { remove: 0 });
    editOutline('run2', waiting, { add: true });
    expect(outlineDraft('run2', waiting).sections.map(s => s.title)).toEqual(['Conclusion', 'Chemistry', 'New section']);
    expect(liveHtml(waiting, { id: 'run2' })).toContain('value="Chemistry"');
  });
  test('while it writes: each section, the one being written, those to come; Write the rest now', () => {
    const html = liveHtml(writing, { id: 'run3' });
    expect(html).toContain('<span class="live-ok">✓</span> 1 Introduction <span class="live-note">· 640 words</span>');
    expect(html).toContain('2 Chemical ageing <span class="live-note">· writing now</span>');
    expect(html).toContain('3 Conclusion · then the abstract and the citation check');
    expect(html).toContain('data-steer="write">Write the rest now</button>');
  });
  test('in the terminal: the same, as lines', () => {
    expect(liveLines(waiting)).toContainEqual({ kind: 'you', text: 'The outline is ready for your OK: enter opens it.' });
    expect(liveLines(waiting)).toContainEqual({ kind: 'text', text: '2 Chemical ageing', note: '· SEI growth' });
    expect(liveLines(writing)).toContainEqual({ kind: 'src-strong', text: '1 Introduction', note: '· 640 words' });
    expect(liveLines(writing)).toContainEqual({ kind: 'dim', text: '2 Chemical ageing', note: '· writing now' });
  });
});
