import { describe, expect, test } from 'bun:test';
import { calendarFile, closedRows, trackingRows } from './tracking.mjs';

// Board "Applications: find, check, track" (3.1, step 4): one tracker, jobs and studies. Read only:
// the followed roads and tracked cards (Activity's schedules) and Job search's own tracker file.
const day = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const now = new Date(2026, 9, 21, 10).getTime();
const road = { id: 's1', road: { dir: 'r1', title: 'Your road to MIT', steps: [
  { n: 1, title: 'How MIT admits', text: '', by: '', done: true },
  { n: 2, title: 'Tests', text: 'Register for the SAT', by: '2026-11-07' },
  { n: 3, title: 'Aid', text: 'Submit the CSS Profile', by: '2026-11-30' },
  { n: 4, title: 'Visa', text: '', by: '' },
] } };
const card = { id: 's2', road: { dir: 'f1', title: 'DAAD study scholarship', steps: [{ n: 1, title: 'DAAD study scholarship', text: 'Apply: DAAD study scholarship', by: '2026-11-15' }], card: { name: 'DAAD study scholarship', kind: 'scholarship', url: 'https://daad.example/s' } } };
const TRACKER = 'date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source\n'
  + '2026-10-02,Northwind,Retail,Data analyst,full time,LinkedIn,interview,,4,"interview 2026-10-24, then a case study",cv.pdf,,linkedin\n'
  + '2026-09-20,Contoso,Tech,Junior developer,full time,site,applied,,3,,cv.pdf,,site\n'
  + '2026-08-01,Fabrikam,Tech,Analyst,full time,site,rejected,,2,,cv.pdf,,site\n';

describe('Tracking: one tracker, jobs and studies', () => {
  test('a followed road: the step you are on, its next dated step, what Golaam reminds you of', () => {
    const [r] = trackingRows({ schedules: [road], tracker: '', now });
    expect(r).toEqual({ kind: 'Road', name: 'Your road to MIT', status: 'step 2 of 4', next: `Register for the SAT by ${day('2026-11-07')}`, doing: 'reminding you of 2 dated steps', ref: { type: 'road', dir: 'r1' } });
  });

  test('a tracked card: preparing, its deadline and days left, the reminder days still ahead', () => {
    const [r] = trackingRows({ schedules: [card], tracker: '', now });
    expect(r).toEqual({ kind: 'Scholarship', name: 'DAAD study scholarship', status: 'preparing', next: `${day('2026-11-15')} · 25 days`, doing: `reminds you ${day('2026-11-08')}, ${day('2026-11-14')}`, ref: { type: 'card', dir: 'f1', name: 'DAAD study scholarship', url: 'https://daad.example/s', schedule: 's2', watching: false } });
  });

  // Board "Dots, Bots and Muse", piece 1: the look's news (a message said so) is its status; the date it added is next.
  test('a tracked card with news from the look: its words as the status, its date next', () => {
    const news = { id: 's2', road: { ...card.road, steps: [{ ...card.road.steps[0], done: true }, { n: 2, title: 'Interview: DAAD study scholarship', text: 'Interview: DAAD study scholarship', by: '2026-11-04', remind: [1, 0], look: true }], news: { status: 'interview', date: '2026-11-04', quote: 'q', from: 'f', at: 1 }, newsLabel: 'interview · 4 Nov' } };
    const [r] = trackingRows({ schedules: [news], tracker: '', now });
    expect(r.status).toBe('interview · 4 Nov');
    expect(r.next).toBe(`${day('2026-11-04')} · 14 days`);
    expect(r.doing).toBe(`reminds you ${day('2026-11-03')}, ${day('2026-11-04')}`);
  });

  // Board "Prepare": a card with a checklist says how far along it is.
  test('a tracked card with a checklist: how many of its steps are done', () => {
    const steps = [{ n: 1, title: 'CV', text: '', by: '', done: true }, { n: 2, title: 'Letter', text: '', by: '' }, ...card.road.steps.map(st => ({ ...st, n: 3 }))];
    const [r] = trackingRows({ schedules: [{ ...card, road: { ...card.road, steps } }], tracker: '', now });
    expect(r.status).toBe('preparing · 1 of 3');
    // Found live: its deadline is the last step's (applying), not the first's ("no date given").
    expect(r.next).toBe(`${day('2026-11-15')} · 25 days`);
    expect(r.doing).toBe(`reminds you ${day('2026-11-08')}, ${day('2026-11-14')}`);
  });

  // Board "Prepare" (3): a person written to: waiting for a reply, its follow-up day, reminded on that day itself.
  test('a person written to: waiting for a reply, the follow-up day, its reminder on that day (not a deadline\'s)', () => {
    const person = { id: 's3', road: { dir: 'p1', title: 'Zoran S. Kapelan', steps: [{ n: 1, title: 'A reply from Zoran S. Kapelan', text: 'No reply from Zoran S. Kapelan yet? Send one short, polite follow-up', by: '2026-10-31', remind: [0] }], card: { name: 'Zoran S. Kapelan', kind: 'person', url: 'https://www.tudelft.nl/x' } } };
    const [r] = trackingRows({ schedules: [person], tracker: '', now });
    expect([r.kind, r.status, r.next, r.doing]).toEqual(['Person', 'waiting for a reply', `${day('2026-10-31')} · 10 days`, `reminds you ${day('2026-10-31')} to follow up`]);
    const [replied] = trackingRows({ schedules: [{ ...person, road: { ...person.road, steps: [{ ...person.road.steps[0], done: true }] } }], tracker: '', now });
    expect(replied.status).toBe('replied');
  });

  // Step 4d: "Watch the page", only when asked (A4b): a page watch in Activity on the card's own page.
  test('a tracked card whose page is watched says so', () => {
    // Activity keeps an address in its standard form (here a host with no path gains a "/"): still the same page.
    const watch = { id: 'w1', kind: 'watch', url: 'https://daad.example/s', title: 'Watch: DAAD study scholarship' };
    const [r] = trackingRows({ schedules: [card, watch], tracker: '', now });
    expect(r.doing).toBe(`reminds you ${day('2026-11-08')}, ${day('2026-11-14')} · watching its page`);
    expect(r.ref.watching).toBe(true);
    expect(trackingRows({ schedules: [card], tracker: '', now })[0].ref.watching).toBe(false);
  });

  test("Job search's applications still open, from its own file: status, a date from its notes, what helps next", () => {
    const rows = trackingRows({ schedules: [], tracker: TRACKER, now });
    expect(rows).toEqual([
      { kind: 'Job', name: 'Data analyst, Northwind', status: 'interview', next: day('2026-10-24'), doing: '/interview to prepare', ref: { type: 'job' } },
      { kind: 'Job', name: 'Junior developer, Contoso', status: 'applied', next: '', doing: '/outcome when you hear back', ref: { type: 'job' } },
    ]);
  });

  test('roads first, then cards, then jobs; nothing at all is no rows', () => {
    expect(trackingRows({ schedules: [card, road], tracker: TRACKER, now }).map(r => r.kind)).toEqual(['Road', 'Scholarship', 'Job', 'Job']);
    expect(trackingRows({ schedules: [], tracker: '', now })).toEqual([]);
  });
});

// Board "Prepare" (P1a): your dates in your own calendar, as a file any calendar opens (no sign-in): each
// dated step still to do, from Activity's own schedules (followed roads, tracked cards), one event each.
describe('Add to my calendar: the file', () => {
  const cardUnchecked = { ...card, road: { ...card.road, steps: [{ n: 1, title: 'CV', text: '', by: '' }, { n: 2, title: 'DAAD study scholarship', text: 'Apply: DAAD study scholarship', by: '2026-11-15', unchecked: true }] } };
  test('each dated step still to do, a whole-day event with its reminder; done and undated ones left out', () => {
    const ics = calendarFile({ schedules: [road, cardUnchecked], now });
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Golaam-Next//Applications//EN\r\n')).toBe(true);
    expect(ics.trim().endsWith('END:VCALENDAR')).toBe(true);
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(3);
    expect(ics).toContain('UID:s1-2@golaam-next\r\n');
    expect(ics).toContain('DTSTART;VALUE=DATE:20261107\r\nDTEND;VALUE=DATE:20261108\r\n');
    expect(ics).toContain('SUMMARY:Register for the SAT\r\n');
    expect(ics).toContain('DESCRIPTION:Your road to MIT\r\n');
    expect(ics).toContain('BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-P1D\r\n');
    // A date no official page gives says so in the event too (board "Unchecked dates").
    // (A long line is folded, as the format asks: read unfolded.)
    expect(ics.replace(/\r\n /g, '')).toContain('DESCRIPTION:DAAD study scholarship · date unchecked: check it on the official page\r\n');
  });
  test('one schedule only, by its id; text escaped as the format asks; lines folded at 75', () => {
    const odd = { id: 's9', road: { dir: 'x', title: String.raw`A, b; c\d`, steps: [{ n: 1, title: 'T', text: 'x'.repeat(100), by: '2026-12-01' }] } };
    const ics = calendarFile({ schedules: [road, odd], now, only: 's9' });
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(ics).toContain(String.raw`DESCRIPTION:A\, b\; c\\d` + '\r\n');
    expect(ics.split('\r\n').every(l => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(calendarFile({ schedules: [], now })).toContain('END:VCALENDAR');
  });
});

describe('What Golaam follows from a chat (board "One Golaam", step 2)', () => {
  const matter = (over = {}) => ({ id: 's9', road: { dir: '', title: 'Deposit dispute', steps: [{ n: 1, title: 'Answer the landlord', text: 'Answer the landlord', by: '2026-10-24' }, { n: 2, title: 'The £750 paid', text: 'The £750 paid', by: '' }], card: { name: 'Deposit dispute with the landlord', kind: 'dispute', url: '', waiting: 'Sarah Khan', source: 'chat' }, ...over } });

  test('its kind in the model\'s words, who you wait on, its next dated step whatever its place, its reminders', () => {
    const [r] = trackingRows({ schedules: [matter()], tracker: '', now });
    expect(r).toEqual({ kind: 'Dispute', name: 'Deposit dispute with the landlord', status: 'waiting on Sarah Khan', next: `${day('2026-10-24')} · 3 days`, doing: `reminds you ${day('2026-10-23')}`, ref: { type: 'matter', name: 'Deposit dispute with the landlord', url: '', schedule: 's9', watching: false } });
  });

  test('the look\'s words win; nobody to wait on: open; nothing dated: no next', () => {
    expect(trackingRows({ schedules: [matter({ newsLabel: 'replied: £750 agreed' })], tracker: '', now })[0].status).toBe('replied: £750 agreed');
    const plain = matter({ card: { name: 'Flight to Dhaka', kind: 'flight', url: '', source: 'chat' }, steps: [{ n: 1, title: 'Flight to Dhaka', text: 'Flight to Dhaka', by: '' }] });
    expect(trackingRows({ schedules: [plain], tracker: '', now })[0]).toMatchObject({ kind: 'Flight', status: 'open', next: '', doing: '' });
  });

  test('closed: not a row; listed apart, newest first, kept as it was', () => {
    const closed = matter({ closedAt: 5, newsLabel: 'paid' });
    const older = { id: 's8', road: { dir: 'f1', title: 'DAAD', steps: [{ n: 1, title: 'DAAD', text: '', by: '' }], card: { name: 'DAAD', kind: 'scholarship', url: '' }, closedAt: 2 } };
    expect(trackingRows({ schedules: [closed, older], tracker: '', now })).toEqual([]);
    expect(closedRows({ schedules: [older, closed] })).toEqual([
      { kind: 'Dispute', name: 'Deposit dispute with the landlord', status: 'paid', closedAt: 5, ref: { type: 'matter', schedule: 's9' } },
      { kind: 'Scholarship', name: 'DAAD', status: 'closed', closedAt: 2, ref: { type: 'card', schedule: 's8' } },
    ]);
  });
});
