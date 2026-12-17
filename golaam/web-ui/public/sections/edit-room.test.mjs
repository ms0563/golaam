import { describe, expect, test } from 'bun:test';
import { roomNote, captionAt, cutsFromStruck, doneChips, findMoments, lengthWords, madeFrom, nextCaptions, nextKept, shortTitle, stripParts, struckFromCuts, transcriptLines, wordAt } from './edit-room.mjs';

// The Edit room (decisions/0004, slice 4d; board 3's drawing): a recording
// edited by its words. The page's own reckoning; the cut is the engine's.

const said = [
  [' So', 0, 0.24], [' um', 0.24, 0.46], [' Golaam', 0.46, 0.74], [' listens', 0.74, 1.02], [' to', 1.02, 1.18], [' your', 1.18, 1.36], [' footage.', 1.36, 1.56],
  [' Every', 4.31, 4.79], [' word', 4.79, 5.01], [' gets', 5.01, 5.25], [' its', 5.25, 5.45], [' own', 5.45, 5.67], [' time.', 5.67, 5.99],
];
const words = said.map(([text, start, end]) => ({ text, start, end }));
const segments = [{ text: 'So um Golaam listens to your footage.', start: 0, end: 1.56 }, { text: 'Every word gets its own time.', start: 4.31, end: 5.99 }];

describe('struck words and the cuts the engine takes', () => {
  test('runs of word numbers, both ways; an edit\'s cuts strike its words again', () => {
    expect(cutsFromStruck(new Set([7, 1, 2, 3, 9]))).toEqual([{ from: 1, to: 3 }, { from: 7, to: 7 }, { from: 9, to: 9 }]);
    expect([...struckFromCuts([{ from: 3, to: 1 }, { from: 12, to: 99 }], 13)].sort((a, b) => a - b)).toEqual([1, 2, 3, 12]);
    expect(cutsFromStruck(new Set())).toEqual([]);
  });
});

describe('the words in lines, as board 3 shows them', () => {
  test('a line a sentence with its time; a long silence between them said; a short one not', () => {
    const lines = transcriptLines(words, segments);
    expect(lines.map(l => l.kind === 'pause' ? `[${l.seconds}]` : `${l.time}:${l.words.join(',')}`)).toEqual(['0:0,1,2,3,4,5,6', '[2.8]', '4.31:7,8,9,10,11,12']);
  });

  test('a very long sentence is broken so a line stays readable', () => {
    const many = Array.from({ length: 90 }, (_, i) => ({ text: ` w${i}`, start: i * 0.3, end: i * 0.3 + 0.25 }));
    expect(transcriptLines(many, []).map(l => l.words.length)).toEqual([40, 40, 10]);
  });

  test('lengths said plainly', () => {
    expect([lengthWords(4.24), lengthWords(42), lengthWords(134), lengthWords(3780)]).toEqual(['4.2 s', '42 s', '2 m 14 s', '1 h 3 m']);
  });
});

describe('finding a moment by what is said', () => {
  test('a phrase across words, any case; every place it is said', () => {
    expect(findMoments(words, 'listens TO your')).toEqual([{ from: 3, to: 5, at: 0.74 }]);
    expect(findMoments(words, 'o').length).toBeGreaterThan(2);
    expect(findMoments(words, '   ')).toEqual([]);
    expect(findMoments(words, 'nowhere')).toEqual([]);
  });

  test('a language written without spaces is found as written (no rule about languages)', () => {
    const ja = [{ text: '時計', start: 0, end: 0.5 }, { text: 'が', start: 0.5, end: 0.6 }, { text: '光る', start: 0.6, end: 1 }];
    expect(findMoments(ja, '計が光')).toEqual([{ from: 0, to: 2, at: 0 }]);
  });
});

describe('playing it', () => {
  test('the word being said; before the first, none', () => {
    expect(wordAt(words, 0.8)).toBe(3);
    expect(wordAt(words, 3)).toBe(6);
    expect(wordAt([{ text: 'a', start: 1, end: 2 }], 0.5)).toBe(-1);
  });

  test('as edited: inside a kept stretch it goes on; in a cut it jumps; past the last, it stops', () => {
    const keeps = [[0, 0.24], [0.46, 1.735], [4.135, 6.165]];
    expect(nextKept(0.1, keeps)).toBeNull();
    expect(nextKept(0.3, keeps)).toBe(0.46);
    expect(nextKept(6.5, keeps)).toBe(Infinity);
  });

  test('the caption on the picture is the sentence being said, its struck words gone', () => {
    const lines = transcriptLines(words, segments);
    expect(captionAt(words, lines, 0.8, new Set([1]))).toBe('So Golaam listens to your footage.');
    expect(captionAt(words, lines, 3.5, new Set())).toBe('');
  });
});

describe('THE CUT, and what is done', () => {
  test('the strip: kept and cut stretches end to end, each its share of the whole', () => {
    const parts = stripParts(10, [[0, 4], [6, 9]]);
    expect(parts.map(p => [p.kept, p.share])).toEqual([[true, 0.4], [false, 0.2], [true, 0.3], [false, 0.1]]);
  });

  test('chips say only what is true; captions and Clean the sound are choices', () => {
    expect(doneChips({ cutWords: 37, silenceSeconds: 134 }, { clean: false, captions: 'burn' }).map(c => [c.done, c.text])).toEqual([
      [true, '37 words cut'], [true, '2 m 14 s of silence cut'], [true, 'captions, in the video'], [false, 'Clean the sound'],
    ]);
    expect(doneChips({ cutWords: 0, silenceSeconds: 0.2 }, { clean: true, captions: 'none' }).map(c => c.text)).toEqual(['no captions', 'the sound cleaned']);
    expect([nextCaptions('file'), nextCaptions('burn'), nextCaptions('none')]).toEqual(['burn', 'none', 'file']);
  });
});

describe("this recording's edits and shorts", () => {
  test('only those made from it, newest first', () => {
    const media = [
      { kind: 'clip', fromRel: 'talk.mp4', name: 'a', mtime: 1 }, { kind: 'clip', fromRel: 'talk.mp4', name: 'b', mtime: 5 },
      { kind: 'clip', fromRel: 'walk.mp4', name: 'c' }, { kind: 'edit', fromRel: 'talk.mp4', name: 'd' }, { kind: 'footage', rel: 'talk.mp4', name: 'talk.mp4' },
    ];
    const made = madeFrom(media, 'talk.mp4');
    expect(made.clips.map(c => c.name)).toEqual(['b', 'a']);
    expect(made.edits.map(e => e.name)).toEqual(['d']);
  });

  test('a short you make yourself is titled by its first words', () => {
    expect(shortTitle(words, 2, 6)).toBe('Golaam listens to your footage');
    expect(shortTitle(words, 0, 12)).toBe('So um Golaam listens to your footage. Every…');
  });
});

describe('asking Golaam from the room: it knows which recording', () => {
  test('a note before the message names the recording, the edit it works from, and strikes not yet exported', () => {
    expect(roomNote({ rel: 'intro.mp4', startedFrom: '', struck: 0 })).toBe('[Edit room · intro.mp4]');
    expect(roomNote({ rel: 'talks/intro.mp4', startedFrom: 'intro (edit 2)', struck: 3 })).toBe('[Edit room · talks/intro.mp4 · from intro (edit 2) · 3 words struck, not exported]');
    expect(roomNote({ rel: 'a.mp4', startedFrom: '', struck: 1 })).toBe('[Edit room · a.mp4 · 1 word struck, not exported]');
  });
});
