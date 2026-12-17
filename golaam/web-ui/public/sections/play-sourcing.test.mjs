import { describe, expect, test } from 'bun:test';
import { failureNote, firstSource, lengthVerdict, nextSource, noteResult, reliabilityScore, sourceChoices, sourceName } from './play-sourcing.mjs';

const addon = (key, name = key) => ({ key, manifest: { name } });
const A = addon('a', 'Classics');
const B = addon('b', 'Other');
const direct = (name, extra = {}) => ({ name, url: `https://media.example/${name}.mp4`, playability: 'browser', sourceKind: 'direct', addon: A, ...extra });
const one = direct('one');
const two = direct('two', { addon: B });
const three = direct('three');
const tube = { name: 'Trailer', ytId: 'DIuI6T48Sj0', playability: 'browser', sourceKind: 'youtube', addon: A };
const link = { name: 'Site', externalUrl: 'https://site.example', playability: 'external', sourceKind: 'external', addon: A };
const peer = { name: 'Peers', infoHash: 'x'.repeat(40), playability: 'p2p', sourceKind: 'p2p', addon: B };
const resolver = { name: 'Needs it', url: 'https://r.example', playability: 'notWebReady', addon: A };

describe('which sources are on offer (lesson 19)', () => {
  test('Recommended: what plays directly; Browser and links adds YouTube and links; Everything adds the rest', () => {
    const all = [one, tube, link, peer, resolver];
    expect(sourceChoices(all).choices).toEqual([one]);
    expect(sourceChoices(all, { preference: 'browser' }).choices).toEqual([one, tube, link]);
    expect(sourceChoices(all, { preference: 'all' }).choices).toEqual(all);
  });

  test('nothing directly playable: a link, then peer-to-peer, then the rest; never nothing', () => {
    expect(sourceChoices([tube, peer]).choices).toEqual([tube]);
    expect(sourceChoices([peer, resolver]).choices).toEqual([peer]);
    expect(sourceChoices([resolver]).choices).toEqual([resolver]);
  });

  test("a hidden add-on's sources are left out; every add-on hidden is said, not shown as no sources", () => {
    expect(sourceChoices([one, two], { hidden: new Set(['b']) }).choices).toEqual([one]);
    const none = sourceChoices([one, two], { hidden: new Set(['a', 'b']) });
    expect([none.choices, none.allHidden]).toEqual([[], true]);
    expect(sourceChoices([]).allHidden).toBe(false);
  });

  test('choosing an add-on keeps only its sources; the add-ons list names each once', () => {
    expect(sourceChoices([one, two, three], { provider: 'b' }).choices).toEqual([two]);
    expect(sourceChoices([one, two, three]).providers.map(entry => entry.key)).toEqual(['a', 'b']);
  });
});

describe('what Play remembers about a source (lesson 5)', () => {
  test('+4 a play, −10 a failure, −5 more for a failure in the last hour', () => {
    const now = 10_000_000;
    let record = noteResult(undefined, true, now);
    record = noteResult(record, true, now);
    expect(reliabilityScore(record, now)).toBe(8);
    record = noteResult(record, false, now);
    expect(reliabilityScore(record, now)).toBe(8 - 10 - 5);
    expect(reliabilityScore(record, now + 3_600_001)).toBe(-2);
    expect(reliabilityScore(null)).toBe(0);
  });
});

describe('which source plays, and which next (lesson 4)', () => {
  const choices = [one, two, three];
  test('the best that has worked before plays first; equal scores keep the add-ons\' order', () => {
    expect(firstSource(choices)).toBe(one);
    expect(firstSource(choices, { score: stream => (stream === three ? 4 : 0) })).toBe(three);
    expect(firstSource(choices, { failed: new Set([one]) })).toBe(two);
  });

  test('after a failure: the best untried direct source, looking past the failed one first', () => {
    expect(nextSource(choices, two, { failed: new Set([two]) })).toBe(three);
    expect(nextSource(choices, three, { failed: new Set([three]) })).toBe(one);
    expect(nextSource(choices, one, { failed: new Set([one, two, three]) })).toBeNull();
    expect(nextSource([one, tube], one, { failed: new Set([one]) })).toBeNull();
  });

  test('a long walk says where it is, so it never looks hung', () => {
    expect(failureNote(choices, new Set([one, two]))).toBe('Source 2 of 3 failed. Trying the next one…');
    expect(failureNote([one], new Set([one]))).toBe('This source failed. Trying the next one…');
  });
});

describe('the right film? (lesson 6)', () => {
  const wrong = { duration: 9 * 3600 + 26 * 60, runtime: 143, type: 'movie' };
  test('a wrong length Play chose is skipped while another is left', () => {
    expect(lengthVerdict({ ...wrong, pickedByViewer: false, othersLeft: true })).toBe('skip');
  });
  test('one the viewer chose, or the last one, plays with a warning', () => {
    expect(lengthVerdict({ ...wrong, pickedByViewer: true, othersLeft: true })).toBe('warn');
    expect(lengthVerdict({ ...wrong, pickedByViewer: false, othersLeft: false })).toBe('warn');
  });
  test('films only, and a right length is fine', () => {
    expect(lengthVerdict({ ...wrong, type: 'series', othersLeft: true })).toBe('ok');
    expect(lengthVerdict({ duration: 5750, runtime: 96, type: 'movie', othersLeft: true })).toBe('ok');
  });
});

test('a source is named by what it is, where it comes from and its quality', () => {
  expect(sourceName({ ...one, name: 'Internet Archive', quality: 4 })).toBe('Internet Archive · Direct · 1080p');
  expect(sourceName(peer)).toBe('Peers · Peer-to-peer');
  expect(sourceName({ playability: 'notWebReady', addon: A })).toBe('Classics · Needs a resolver');
});
