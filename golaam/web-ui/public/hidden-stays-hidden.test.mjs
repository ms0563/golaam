// The user's Applications screen, 2026-11-11: an empty copper-bordered bar under "What are you after?".
// It was the card that shows what Golaam understood, made with `card.hidden = true` (sections/understand.mjs):
// `.apps-card { display: flex }` beat the hidden attribute, so the empty card showed its border and padding
// before anything was asked. Measured on the app, every section and Settings tab: two elements carried
// `hidden` and were still laid out, that card (860x26) and #chat-color-dot (4x0, in the bottom bar).
// The browser's own rule for `hidden` is the weakest there is: any class that sets `display` wins over it
// (style.css says so above `.drop-overlay[hidden]`). So: an element the page hides with `hidden`, and that
// style.css gives a display, has a `[hidden] { display: none }` rule strong enough to win.
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';

const here = new URL('./', import.meta.url);
const read = name => readFileSync(new URL(name, here), 'utf8');
const css = read('style.css').replace(/\/\*[\s\S]*?\*\//g, '');
const html = read('index.html').replace(/<!--[\s\S]*?-->/g, '');
const scripts = ['chat.js', ...readdirSync(new URL('sections/', here)).filter(f => f.endsWith('.mjs') && !f.includes('.test.')).map(f => `sections/${f}`)];

/** Every plain rule, one selector at a time: { selector, body, at } (at = its place in the file). */
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .flatMap((m, at) => m[1].split(';').at(-1).split(',').map(selector => ({ selector: selector.trim(), body: m[2], at })))
  .filter(rule => rule.selector && !rule.selector.startsWith('@'));
const declared = (body, prop) => body.split(';').map(d => d.split(':')).filter(([p]) => p.trim() === prop).map(([, ...v]) => v.join(':').trim()).at(-1);

/** The last part of a selector, what the rule lands on: its names ('.a', '#b'), and whether that is all of it
    (plain) or all of it plus [hidden] (hidden). A rule with a state (:hover, [open], ::before) is neither. */
function target(selector) {
  const last = selector.split(/\s*[>+~]\s*|\s+/).at(-1);
  const names = last.match(/[.#][\w-]+/g) ?? [];
  const rest = last.replace(/[.#][\w-]+/g, '').replace(/^(?:[\w-]+|\*)/, '');
  return { names, hidden: rest === '[hidden]', plain: rest === '' };
}
/** How strongly a selector speaks: ids, then classes, attributes and pseudo-classes. */
const weight = selector => (selector.match(/#[\w-]+/g) ?? []).length * 100
  + (selector.match(/\.[\w-]+|\[[^\]]*\]|(?<!:):(?!:)[\w-]+/g) ?? []).length;

/** What the page hides with the hidden attribute: each element as { names, where }. */
export function hiddenByThePage() {
  const found = [];
  const idClasses = {};
  for (const m of html.matchAll(/<\w+\b([^>]*)>/g)) {
    const id = m[1].match(/\bid="([\w-]+)"/)?.[1];
    const classes = (m[1].match(/\bclass="([^"]*)"/)?.[1] ?? '').split(/\s+/).filter(Boolean).map(c => `.${c}`);
    if (id) idClasses[id] = classes;
    if (/(^|\s)hidden(\s|=|$)/.test(m[1]) && (id || classes.length)) found.push({ names: [...(id ? [`#${id}`] : []), ...classes], where: 'index.html' });
  }
  for (const file of scripts) {
    const text = read(file);
    const namesOf = {};
    // const card = el('div', 'apps-card')  ·  x.className = 'a b'  ·  const $x = document.getElementById('id')
    for (const m of text.matchAll(/(?:const|let)\s+([\w$]+)\s*=\s*[\w$.]+\(\s*'[\w-]+'\s*,\s*'([\w -]+)'/g)) namesOf[m[1]] = m[2].split(/\s+/).map(c => `.${c}`);
    for (const m of text.matchAll(/([\w$]+)\.className\s*=\s*'([\w -]+)'/g)) namesOf[m[1]] = m[2].split(/\s+/).map(c => `.${c}`);
    for (const m of text.matchAll(/(?:const|let)\s+([\w$]+)\s*=\s*document\.getElementById\('([\w-]+)'\)/g)) namesOf[m[1]] = [`#${m[2]}`, ...(idClasses[m[2]] ?? [])];
    const seen = new Set();
    for (const m of text.matchAll(/([\w$]+)\.hidden\s*=(?!=)/g)) {
      if (!namesOf[m[1]] || seen.has(m[1])) continue;
      seen.add(m[1]);
      found.push({ names: namesOf[m[1]], where: file });
    }
  }
  return found;
}

/** Those of them that would still show: a rule gives the element a display, and no stronger `[hidden]` rule takes it away. */
export function stillShowing() {
  const out = new Set();
  const important = rule => /!important/.test(declared(rule.body, 'display'));
  for (const { names, where } of hiddenByThePage()) {
    const lands = rule => { const t = target(rule.selector); return t.names.length > 0 && t.names.every(n => names.includes(n)) ? t : null; };
    const shows = rules.filter(rule => { const d = declared(rule.body, 'display'); return lands(rule)?.plain && d && !d.startsWith('none'); });
    const hides = rules.filter(rule => lands(rule)?.hidden && (declared(rule.body, 'display') ?? '').startsWith('none'));
    const beats = (hide, show) => !important(show) && (important(hide) || weight(hide.selector) > weight(show.selector)
      || (weight(hide.selector) === weight(show.selector) && hide.at > show.at));
    const loud = shows.find(show => !hides.some(hide => beats(hide, show)));
    if (loud) out.add(`${names.join('')} (${where}): ${loud.selector} { display: ${declared(loud.body, 'display')} }`);
  }
  return [...out].sort();
}

describe('what the page hides stays hidden', () => {
  test('the page hides things with the hidden attribute, and this test can see them', () => {
    const seen = hiddenByThePage();
    const said = seen.map(e => `${e.names.join('')} ${e.where}`);
    expect(said).toContain('.apps-card sections/understand.mjs');
    expect(said).toContain('#chat-color-dot.chat-color-dot index.html');
    expect(seen.length).toBeGreaterThan(40);
  });

  test('a class that sets a display never beats `hidden`: a [hidden] rule answers it', () => {
    expect(stillShowing()).toEqual([]);
  });
});
