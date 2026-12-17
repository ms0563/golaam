// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser in the chat: its card (boards 16–17)
// ─────────────────────────────────────────────────────────────────────────────
// Browser tool steps in a row draw one card: where the browser is, a picture
// of the page as it looks now, and each step, the one going with a dot that
// breathes. Take control brings the window to you and Golaam waits (board 17:
// "you're in control", Show the window, Give back to Golaam).
//
// The picture is the one the tool leaves after every step
// (services/browser/golaamBrowser.ts), fetched fresh from /api/browser/shot.
// A past chat opened again draws its steps without a picture: the browser has
// moved on since.
//
// Inside Golaam (boards 20–21, the default): the page plays live in the panel
// beside the chat (browser-dock.mjs), so the card keeps its steps, says "live
// on the right", and opens that panel when clicked. Its picture shows only to
// ring what a step asks to touch. Control is taken and given back there.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';
import { factsHtml, holdAsk, keysHint, realParts, saysHtml, wake } from './trust.mjs';

const svg = (d, s = 14, extra = '') => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${extra}>${d}</svg>`;
const GLOBE = svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 16);
const GLOBE_SMALL = svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 13);
const HAND = svg('<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>', 13);
const CHECK = svg('<path d="M20 6L9 17l-5-5"/>', 13, ' stroke-width="2.5"');
const CURSOR = svg('<path d="M4 4l7 17 2.5-7.5L21 11z"/>', 14);
const CROSS = svg('<path d="M18 6L6 18M6 6l12 12"/>', 13, ' stroke-width="2.5"');

/** "jobs.bdjobs.com › search", as the card names where it is. */
export function placeOf(url) {
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    const first = u.pathname.split('/').filter(Boolean)[0];
    return `${u.hostname}${first ? ` › ${decodeURIComponent(first).slice(0, 40)}` : ''}`;
  } catch {
    return '';
  }
}

/** What a step says: the model's own words for it, else the action in plain words. */
export function stepText(input = {}) {
  if (input.step?.trim()) return input.step.trim();
  const place = input.url ? placeOf(input.url).split(' › ')[0] : '';
  return {
    open: `Opening ${place || 'a page'}`,
    snapshot: input.query ? `Looking for “${input.query}”` : 'Looking over the page',
    text: 'Reading the page',
    screenshot: 'Looking at the page',
    back: 'Going back',
    tabs: 'Checking its tabs',
    close: 'Closing a tab',
    scroll: 'Scrolling',
    click: 'Clicking',
    type: input.text ? `Typing “${input.text.slice(0, 40)}”` : 'Typing',
    select: input.option ? `Choosing “${input.option.slice(0, 40)}”` : 'Choosing',
    press: input.key ? `Pressing ${input.key}` : 'Pressing a key',
    hand_over: 'Handing the browser to you',
  }[input.action] ?? 'Browsing';
}

/** The tool result's first line: "Tab <id> · <title> · <url>". */
export function parseWhere(text) {
  const m = /^Tab ([0-9a-f]{8}) · (.*) · (\S+)$/m.exec(String(text ?? ''));
  return m ? { tab: m[1], title: m[2], url: m[3] } : null;
}

/**
 * The ask under the card (board 16): the question, the element ringed in the
 * picture above, and the answers. A step for real (board H1) says so, lists
 * why, and is answered Don’t or Do it, never "Always on this site".
 */
export function askBoxHtml({ ask, question, real = [] }) {
  const thing = { link: 'link', field: 'field', choice: 'list' }[ask?.kind] ?? 'button';
  const title = `<div class="browser-ask-title"><span class="browser-ask-icon">${CURSOR}</span><span>${escapeHtml(question || 'Let Golaam act on this page?')}</span></div>`;
  const ringed = ask && ask.action !== 'press' ? `The ringed ${thing} in the picture above. ` : '';
  // Board 7: what Golaam's code read from the page apart from what the AI says; Take control beside the answers.
  if (real.length) {
    const { says, checked } = realParts(real);
    return `<div class="browser-ask-real">For real</div>` + title +
      factsHtml([['On', ask?.host ?? ''], ['Golaam checked', checked.join(' · ')]]) + saysHtml(says) +
      `<div class="browser-ask-sub">${ringed}Asked in every mode, Bypass too. Each time is its own yes.</div>` +
      `<div class="browser-ask-buttons">${keysHint()}<button type="button" class="browser-ghost" data-ask="deny">Don’t</button><button type="button" class="browser-ghost" data-ask="take">${HAND} Take control</button><button type="button" class="browser-primary" data-ask="allow">Do it</button></div>`;
  }
  return title +
    `<div class="browser-ask-sub">${ringed}Reading and moving between pages never asks.</div>` +
    `<div class="browser-ask-buttons">${keysHint()}<button type="button" class="browser-ghost" data-ask="deny">Don’t</button>${ask?.host ? '<button type="button" class="browser-ghost" data-ask="always">Always on this site</button>' : ''}<button type="button" class="browser-primary" data-ask="allow">Allow</button></div>`;
}

export function createBrowserCards({ addError, token = '', dock = null }) {
  /** tool call id -> { card, stepEl } */
  const steps = new Map();
  /** Open questions: permission request id -> close it. */
  const asks = new Map();
  /** Every card, to show "you're in control" on all of them. */
  const cards = new Set();
  let inControl = false;
  /** Inside Golaam (the live panel) or in its own window: Settings → Browser says which. */
  let inside = false;

  const topHtml = right => `<div class="browser-card-top"><span class="browser-card-icon">${GLOBE}</span><div class="browser-card-text"><div class="browser-card-title">Golaam’s browser</div><div class="browser-card-where">Opening&hellip;</div></div>${right}</div>`;

  function newCard(body, { replay = false } = {}) {
    const el = document.createElement('div');
    el.className = 'browser-card';
    el.innerHTML =
      topHtml(`<button type="button" class="browser-ghost" data-browser-take>${HAND} Take control</button><span class="browser-control-note"><span class="browser-dot"></span>you’re in control</span>${replay ? '' : '<span class="browser-live-note"><span class="dock-dot"></span>live on the right</span>'}`) +
      `<div class="browser-shot" hidden><img alt="The page in Golaam’s browser"></div>` +
      `<div class="browser-steps"></div>` +
      `<div class="browser-control"><div class="browser-control-text">The window is on your screen. Golaam does nothing until you give it back.</div><div class="browser-control-buttons"><button type="button" class="browser-ghost" data-browser-show>${GLOBE_SMALL} Show the window</button><button type="button" class="browser-primary" data-browser-give>Give back to Golaam</button></div></div>`;
    el.classList.toggle('is-in-control', inControl);
    el.classList.toggle('is-inside', inside);
    el.querySelector('img').addEventListener('error', () => { el.querySelector('.browser-shot').hidden = true; });
    // Inside Golaam, the card is the way back to the live panel.
    el.addEventListener('click', e => { if (inside && !e.target.closest('button')) dock?.open(); });
    body.appendChild(el);
    const card = { el, where: el.querySelector('.browser-card-where'), shot: el.querySelector('.browser-shot'), img: el.querySelector('img'), list: el.querySelector('.browser-steps') };
    cards.add(card);
    return card;
  }

  /** The card a step joins: the last one in this reply, when nothing was said or done after it. */
  function cardFor(body, { replay = false } = {}) {
    const last = [...body.querySelectorAll('.browser-card')].pop();
    if (last) {
      let next = last.nextElementSibling;
      while (next && next.classList.contains('thinking')) next = next.nextElementSibling;
      if (!next) return [...cards].find(c => c.el === last);
    }
    const card = newCard(body, { replay });
    // A run of steps starts: the live panel opens beside the chat (board 20).
    if (inside && !replay) dock?.open();
    return card;
  }

  /** While the user has the browser, the cards follow it: the strip's own Give back button ends it too. */
  let following = null;
  function setControl(on) {
    inControl = on;
    for (const card of cards) card.el.classList.toggle('is-in-control', on);
    if (on && !following) {
      following = setInterval(async () => {
        try {
          const res = await fetch('/api/browser/control').then(r => r.json());
          if (res.ok && !res.inControl) setControl(false);
        } catch { /* next time */ }
      }, 3000);
    } else if (!on && following) {
      clearInterval(following);
      following = null;
    }
  }

  async function control(take) {
    try {
      const res = await fetch(`/api/browser/control${take ? '?take=1' : ''}`, { method: 'POST' }).then(r => r.json());
      if (!res.ok) throw new Error(res.error || 'The browser did not answer.');
      setControl(Boolean(res.inControl));
    } catch (error) {
      addError?.(`Golaam’s browser: ${error.message}`);
    }
  }

  // One listener for every card's buttons.
  document.addEventListener('click', e => {
    const hit = sel => e.target.closest?.(sel);
    if (hit('[data-browser-take]') || hit('[data-browser-show]')) { e.preventDefault(); void control(true); }
    else if (hit('[data-browser-give]')) { e.preventDefault(); void control(false); }
  });

  return {
    /** A Browser call: a step on the reply's card. */
    addStep(body, toolId, input, { replay = false } = {}) {
      const card = cardFor(body, { replay });
      for (const going of card.list.querySelectorAll('.browser-step.is-now')) going.classList.replace('is-now', 'is-done');
      const stepEl = document.createElement('div');
      stepEl.className = 'browser-step is-now';
      stepEl.innerHTML = `<span class="browser-step-mark"><span class="browser-dot"></span></span><span class="browser-step-text">${escapeHtml(stepText(input))}</span>`;
      card.list.appendChild(stepEl);
      if ((input?.action === 'open' || input?.action === 'hand_over') && input.url) card.where.textContent = placeOf(input.url) || card.where.textContent;
      // Handing over (board 17): the card says the user has it, straight away.
      if (input?.action === 'hand_over' && !replay) {
        if (inside) dock?.open();
        setTimeout(() => setControl(true), 1500);
      }
      steps.set(toolId, { card, stepEl });
      return true;
    },
    has: toolId => steps.has(toolId),
    /** Its result: where the browser is now, the picture (live turns only), the step done or not. */
    result(toolId, content, isError, { replay = false } = {}) {
      const step = steps.get(toolId);
      if (!step) return false;
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(c => c?.text ?? '').join('\n') : '';
      const where = parseWhere(text);
      step.stepEl.classList.remove('is-now');
      if (isError || !where && /^(Not opened|The page did not load|The browser could not|No tab|open needs)/.test(text)) {
        step.stepEl.classList.add('is-failed');
        step.stepEl.querySelector('.browser-step-mark').innerHTML = CROSS;
        step.stepEl.title = text.split('\n')[0];
        return true;
      }
      step.stepEl.classList.add('is-done');
      step.stepEl.querySelector('.browser-step-mark').innerHTML = CHECK;
      if (where) {
        step.card.where.textContent = placeOf(where.url) || where.title || step.card.where.textContent;
        if (!replay && !inside) {
          step.card.img.style.objectPosition = '';
          // An <img> is no fetch(): the page's token wrapper does not reach it, so it rides in the address.
          step.card.img.src = `/api/browser/shot?tab=${where.tab}&v=${Date.now()}&token=${encodeURIComponent(token)}`;
          step.card.shot.hidden = false;
        }
      }
      return true;
    },
    /**
     * A step that acts asks (board 16, step 5b): under the card, with the
     * element ringed in its picture. Resolves 'allow' or 'deny'; "Always on
     * this site" allows this one and stops asking there.
     */
    async ask(body, request) {
      let ask = null;
      try { ask = (await fetch('/api/browser/ask').then(r => r.json())).ask ?? null; } catch { /* asked in general words */ }
      const card = cardFor(body);
      if (ask?.tab) {
        card.img.src = `/api/browser/shot?tab=${ask.tab}&v=${Date.now()}&token=${encodeURIComponent(token)}`;
        // The picture shows the part of the page with the ringed element in it.
        card.img.style.objectPosition = Number.isFinite(ask.at_y) ? `center ${ask.at_y}%` : '';
        card.shot.hidden = false;
        card.el.classList.add('is-asking');
      }
      // A step for real (board H1) lists why; it has no "Always on this site".
      const real = Array.isArray(request?.input?.real) ? request.input.real.filter(r => typeof r === 'string') : [];
      const box = document.createElement('div');
      box.className = real.length ? 'browser-ask is-real' : 'browser-ask';
      box.innerHTML = askBoxHtml({ ask, question: ask?.question ?? request?.input?.question, real });
      card.el.after(box);
      // Board 7: no focus taken (an Enter meant for the message box said yes), the yeses asleep a moment.
      wake([box.querySelector('[data-ask="allow"]'), box.querySelector('[data-ask="always"]')]);
      return new Promise(resolve => {
        const release = holdAsk(request.id, () => done('deny'), box.querySelector('[data-ask="allow"]'));
        const done = behavior => { release(); box.remove(); card.el.classList.remove('is-asking'); asks.delete(request.id); resolve(behavior); };
        asks.set(request.id, () => done('deny'));
        box.addEventListener('click', async e => {
          const choice = e.target.closest('[data-ask]')?.dataset.ask;
          if (!choice) return;
          // Take control: "I'll do it myself". This step is a no; the browser is the user's until given back.
          if (choice === 'take') {
            done('deny');
            void control(true);
          } else if (choice === 'always') {
            await fetch(`/api/browser/sites?host=${encodeURIComponent(ask.host)}`, { method: 'POST' }).catch(() => {});
            done('allow');
          } else done(choice);
        });
      });
    },
    /** The question expired or the turn ended: it goes. */
    closeAsk(requestId) {
      const close = asks.get(requestId);
      if (!close) return false;
      close();
      return true;
    },
    /** Golaam-Web opened: inside or in a window, and is the user still in control from before? */
    async load() {
      try {
        const mode = await fetch('/api/browser/mode').then(r => r.json());
        if (mode.ok) this.setMode(mode.mode);
      } catch { /* in its own window, as before */ }
      try {
        const res = await fetch('/api/browser/control').then(r => r.json());
        if (res.ok) setControl(Boolean(res.inControl));
      } catch { /* the cards show Take control */ }
    },
    /** Settings → Browser changed how it shows: every card follows. */
    setMode(mode) {
      inside = mode === 'inside';
      for (const card of cards) card.el.classList.toggle('is-inside', inside);
      if (!inside) dock?.close();
    },
    /** The live panel saw control change. */
    setControl: on => setControl(on),
  };
}
