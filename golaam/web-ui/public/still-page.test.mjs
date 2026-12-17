// Board "A page that holds still" (https://claude.ai/artifact/8cW5iVb3CueDXsp54JyY2v; the user, 2026-11-10: 1A, 2A).
// The user: a local model is "painfully slow" in Golaam Next. Measured on their laptop (qwen2.5:7b, the same
// question): 330 s in the app, 97 s straight to Ollama; the model wrote at 0.9 tokens a second in the app and
// 3.3 alone. The cause was the page: a background that drifts forever makes the window redraw 60 times a
// second, and on that laptop the app took 1.8 of the 4 cores the model needs (idle on a new chat: 1.6). With
// the page holding still: 125 s, 3.0 tokens a second, 0.24 of a core.
// DESIGN.md, Motion: "The orb breathes while Golaam works. Nothing else moves by itself."
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Every @keyframes: its name -> the properties it changes. */
function keyframes(text) {
  const found = {};
  for (const m of text.matchAll(/@keyframes\s+([\w-]+)\s*\{/g)) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    while (depth && i < text.length) { if (text[i] === '{') depth++; else if (text[i] === '}') depth--; i++; }
    const props = new Set();
    for (const step of text.slice(start, i - 1).matchAll(/\{([^{}]*)\}/g)) {
      for (const d of step[1].split(';')) { const p = d.split(':')[0].trim(); if (p) props.add(p); }
    }
    found[m[1]] = [...props].sort();
  }
  return found;
}

/** Every plain rule (the innermost blocks; a keyframe's steps are left out): [selector, declarations]. */
function rules(text) {
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(m => [m[1].trim().split('\n').at(-1).trim(), m[2]])
    .filter(([selector]) => !/^(from|to|[\d.,%\s]+)$/.test(selector));
}

const frames = keyframes(css);
const all = rules(css);
const named = body => Object.keys(frames).filter(name => new RegExp(`(^|[^\\w-])${name}([^\\w-]|$)`).test(body));

/** The animations that never end: named on an `animation` that says infinite, or swapped in by `animation-name`. */
function forever() {
  const names = new Set();
  for (const [, body] of all) {
    for (const d of body.split(';')) {
      const [prop, ...rest] = d.split(':');
      const value = rest.join(':');
      if (prop.trim() === 'animation') for (const part of value.split(',')) { if (/\binfinite\b/.test(part)) for (const n of named(part)) names.add(n); }
      if (prop.trim() === 'animation-name') for (const n of named(value)) names.add(n);
    }
  }
  return [...names].sort();
}

describe('a page that holds still', () => {
  test('the background never moves: the glows and the grain are not animated and are not layers of their own', () => {
    const background = all.filter(([selector]) => /\.aurora\b|\.aurora-\d|\.film-grain/.test(selector));
    expect(background.length).toBeGreaterThan(3);
    for (const [selector, body] of background) {
      // `animation: none` (reduce motion) is fine; a named animation is not.
      expect(`${selector}: ${named(body).join(' ') || 'still'}`).toBe(`${selector}: still`);
      // will-change kept each blurred glow as its own layer, put together again on every frame (measured:
      // 187% of one core while waiting with it, 103% without).
      expect(`${selector}: ${/will-change/.test(body)}`).toBe(`${selector}: false`);
    }
    for (const gone of ['aurora-drift-a', 'aurora-drift-b', 'grain-shift']) expect(Object.keys(frames)).not.toContain(gone);
  });

  test('what moves forever is on this short list: the marks that say Golaam is working', () => {
    // Adding to this list is a design decision (DESIGN.md, Motion), not a detail: every name here keeps the
    // window redrawing for as long as it shows.
    expect(forever()).toEqual([
      'activity-breathe', 'activity-live', 'activity-ring', 'activity-ring-small', 'activity-sweep', 'answer-ring',
      'blink', 'bot-scan', 'jump-breathe', 'rail-dot-pulse', 'think-pulse', 'tool-step-pulse',
    ]);
  });

  test('and each of them only fades, slides or grows: nothing is repainted on every frame', () => {
    // opacity and transform are done by the graphics chip alone; a shadow, a colour or a background position
    // makes the page paint again 60 times a second (the orb's ring was a growing box-shadow).
    for (const name of forever()) {
      expect(`${name}: ${frames[name].filter(p => p !== 'opacity' && p !== 'transform').join(', ') || 'ok'}`).toBe(`${name}: ok`);
    }
  });

  test('a heading shines once as it arrives, then rests (2A)', () => {
    expect(Object.keys(frames)).toContain('hero-shine');
    expect(forever()).not.toContain('hero-shine');
    const shining = all.filter(([, body]) => /hero-shine/.test(body));
    expect(shining.length).toBeGreaterThan(1);
  });

  test("the orb's ring looks as it did: a disc behind the orb that grows and fades, the orb drawn over it", () => {
    for (const orb of ['.message.assistant .avatar.is-live', '.activity-orb.is-live']) {
      const ring = all.find(([selector]) => selector === `${orb}::before`)?.[1] ?? '';
      const face = all.find(([selector]) => selector === `${orb}::after`)?.[1] ?? '';
      expect(`${orb} ring: ${/animation:\s*(answer-ring|activity-ring)\b/.test(ring) && /z-index:\s*-2/.test(ring)}`).toBe(`${orb} ring: true`);
      expect(`${orb} face: ${/background:\s*inherit/.test(face) && /z-index:\s*-1/.test(face)}`).toBe(`${orb} face: true`);
    }
  });
});
