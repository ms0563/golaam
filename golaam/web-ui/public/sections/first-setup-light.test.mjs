// The first setup in Light. 2026-12-16, the user: with the light theme "I can't even see what's written". The
// setup's colours were the dark look's, written in (a near-black glow behind the title, near-black rows, light
// grey text), with no light version, while Golaam's Light swaps only the shared colours (look.js). This keeps
// every colour written into the setup's styles paired with a light one, as every other screen has.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const start = css.indexOf('/* ---------- the first setup (sections/first-setup.mjs)');
const end = css.indexOf('/* ---------- Models for this computer');
const section = css.slice(start, end).replace(/\/\*[\s\S]*?\*\//g, '');

/** The rules of a CSS text, as [selector, body], top level and inside @media alike. */
function rules(text) {
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) out.push([m[1].replace(/@media[^{]*\{/, '').trim(), m[2]]);
  return out;
}

const lightAt = section.indexOf('@media (prefers-color-scheme: light)');
const darkPart = lightAt < 0 ? section : section.slice(0, lightAt);
const lightPart = lightAt < 0 ? '' : section.slice(lightAt);
const lightSelectors = new Set(rules(lightPart).flatMap(([sel]) => sel.split(',').map(s => s.trim())));

// The orb is the same copper ball in both looks; its colours are the brand's, not a background or a text.
const SAME_IN_BOTH = new Set(['.fs-orb']);

describe('the first setup in Light', () => {
  test('there is a light version of the setup at all', () => {
    expect(lightAt).toBeGreaterThan(0);
  });

  test('every colour written into the setup (not a shared colour) has a light version', () => {
    const missing = [];
    for (const [sel, body] of rules(darkPart)) {
      // A written colour: a hex or rgb in a colour, background or border (shared colours are var(--…)).
      const written = body.split(';').filter(d => /^\s*(color|background|border(-[a-z]+)?)\s*:/.test(d) && /#[0-9a-f]{3,8}\b|rgba?\(/i.test(d));
      if (!written.length) continue;
      for (const one of sel.split(',').map(s => s.trim())) {
        if (SAME_IN_BOTH.has(one)) continue;
        if (!lightSelectors.has(one)) missing.push(`${one} { ${written.join(';').trim()} }`);
      }
    }
    expect(missing).toEqual([]);
  });

  test('the light version uses Golaam\'s shared colours, never new dark ones', () => {
    for (const [, body] of rules(lightPart)) expect(body).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
