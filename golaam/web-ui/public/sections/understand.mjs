// ─────────────────────────────────────────────────────────────────────────────
// Applications' one box and "Here is what I understood" (board "Applications:
// find, check, track", 3.1, step 2b): the words both screens show, and the
// page's box and card
// ─────────────────────────────────────────────────────────────────────────────
// You type what you are after in your own words; POST /api/applications/
// understand (routes/understand.mjs) has the model you picked say what it
// understood, in a fixed shape; the card shows it before anything starts (U1a),
// with one question when something is missing, the cost (U2a: no depth switch)
// and Start or Change something. A job puts today's Job search's /scrape in the box below
// with your words (U3a). The terminal's /applications draws the same card from
// understoodCard().
// ─────────────────────────────────────────────────────────────────────────────
import { YOU_FIELDS } from './studies.mjs';
import { prettyModelId } from './scheduled.mjs';

export const ASK_EXAMPLES = ['Undergrad CS at MIT', "a fully funded master's in Germany", 'data analyst jobs in Toronto'];
export const ASK_PLACEHOLDER = `What are you after? e.g. ${ASK_EXAMPLES.join(' · ')}`;

const COSTS = {
  road: 'About 10–15 min · ~30 AI calls',
  options: 'About 3–5 min · ~10 AI calls',
  // Board "Prepare" (3): two model calls; the rest is Golaam's own work in the academic databases.
  people: 'About 2–4 min · 2 AI calls',
};
// What Start can do yet, while the plan is built a part at a time (board 3.1's steps).
const START = {
  road: { ready: true, note: '' },
  options: { ready: true, note: '' },
  people: { ready: true, note: '' },
  job: { ready: true, note: '' },
};

/** The card's words from what the model understood; the model's name for the cost. */
export function understoodCard(u, modelName = '') {
  const savedWords = YOU_FIELDS.filter(f => u.saved?.[f.key]).map(f => f.say(u.saved[f.key]));
  const lines = [
    u.summary,
    u.forYou ? `For you: ${u.forYou}` : '',
    u.reads ? `It will read: ${u.reads}` : '',
    u.kind === 'road' && u.alsoCards ? 'With it: aid and scholarships for this road, as cards.' : '',
    savedWords.length ? `Saved to You: ${savedWords.join(' · ')}.` : '',
  ].filter(Boolean);
  let cost = '';
  if (COSTS[u.kind]) cost = [COSTS[u.kind], modelName ? `on ${modelName}` : ''].filter(Boolean).join(' ') + (u.kind === 'road' ? ' · reads the official pages properly' : u.kind === 'people' ? ' · from their own papers' : '');
  if (u.kind === 'job') cost = "Job search's /scrape, with your words";
  const start = START[u.kind]
    ? {
        label: 'Start',
        ...START[u.kind],
        ...(u.kind === 'job' ? { send: `/scrape ${u.jobQuery || u.title}`.trim() } : {}),
        // A road (step 2c) or options (step 4): started as a research run of that kind, named and for what it understood.
        ...(u.kind === 'road' || u.kind === 'options' || u.kind === 'people' ? { run: { kind: u.kind, topic: u.title || u.summary, target: u.summary || u.title } } : {}),
      }
    : null;
  return { heading: 'Here is what I understood', title: u.title || 'Not sure yet', lines, ask: u.ask ?? null, cost, start };
}

/** The page's box and card, under You. putInBox(text) puts a job's command in the box below (B1a); startRun({kind, topic, target})
 *  starts a road or options and answers { ok, error }; onSaved() redraws You. */
export function createAsk({ host, currentSelection = () => ({}), modelName = () => '', putInBox = () => {}, startRun = async () => ({ ok: false }), onSaved = () => {}, fetcher = fetch }) {
  if (!host) return { focus() {} };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  const form = el('form', 'apps-ask-form');
  const input = el('input', 'apps-ask-input');
  input.id = 'apps-ask-input';
  input.type = 'text';
  input.maxLength = 500;
  input.placeholder = ASK_PLACEHOLDER;
  input.setAttribute('aria-label', 'What are you after?');
  form.append(input);
  const hint = el('div', 'apps-ask-hint', 'Say it in your own words, in any language: a university, a course, "help me find…", a job. Golaam works out what you mean, and shows you before it starts.');
  const card = el('div', 'apps-card');
  card.hidden = true;
  host.append(form, hint, card);

  let text = '';
  let answers = [];

  function drawCard(u, runsOn = '') {
    // A road runs on the model last chatted with, as every research run does; named as the server says.
    const c = understoodCard(u, runsOn ? prettyModelId(runsOn) : modelName());
    card.textContent = '';
    card.hidden = false;
    card.append(el('div', 'apps-card-head', c.heading));
    card.append(el('div', 'apps-card-title', c.title));
    for (const line of c.lines) card.append(el('div', 'apps-card-line', line));
    if (c.ask) {
      const ask = el('div', 'apps-card-ask');
      ask.append(el('div', 'apps-card-q', `One thing first: ${c.ask.question}`));
      const row = el('div', 'apps-card-row');
      for (const choice of c.ask.choices) {
        const b = el('button', 'chip', choice);
        b.type = 'button';
        b.addEventListener('click', () => {
          answers = [...answers, { question: c.ask.question, answer: choice, field: c.ask.field }];
          void understand();
        });
        row.append(b);
      }
      ask.append(row);
      card.append(ask);
    }
    const row = el('div', 'apps-card-row apps-card-foot');
    if (c.cost) row.append(el('span', 'apps-card-cost', c.cost));
    if (c.start) {
      const start = el('button', 'btn primary', c.start.label);
      start.type = 'button';
      start.disabled = !c.start.ready;
      if (c.start.ready && c.start.send) start.addEventListener('click', () => putInBox(c.start.send));
      if (c.start.ready && c.start.run) {
        start.addEventListener('click', async () => {
          start.disabled = true;
          const a = await startRun(c.start.run).catch(e => ({ ok: false, error: e.message }));
          card.querySelector('.apps-card-started')?.remove();
          const said = el('div', a.ok ? 'apps-card-started' : 'apps-card-error apps-card-started', a.ok
            ? `Started: ${c.start.run.topic}. It works in the background (Activity shows it), and ${c.start.run.kind === 'road' ? 'its road is' : 'what it finds is'} ready here when it is done.`
            : `It did not start: ${a.error ?? 'try again.'}`);
          card.append(said);
          if (!a.ok) start.disabled = false;
        });
      }
      row.append(start);
    }
    const change = el('button', 'btn ghost', 'Change something');
    change.type = 'button';
    change.addEventListener('click', () => { card.hidden = true; input.focus(); input.select(); });
    row.append(change);
    card.append(row);
    if (c.start && !c.start.ready && c.start.note) card.append(el('div', 'apps-card-note', c.start.note));
  }

  function drawWaiting(words) {
    card.textContent = '';
    card.hidden = false;
    card.append(el('div', 'apps-card-head', words));
  }

  function drawError(message) {
    card.textContent = '';
    card.hidden = false;
    card.append(el('div', 'apps-card-error', message));
    const again = el('button', 'btn ghost', 'Try again');
    again.type = 'button';
    again.addEventListener('click', () => void understand());
    card.append(again);
  }

  async function understand() {
    drawWaiting('Understanding what you are after…');
    try {
      const { provider, model } = currentSelection();
      const a = await (await fetcher('/api/applications/understand', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, provider, model, answers }) })).json();
      if (!a.ok) return drawError(a.error ?? 'That did not work.');
      drawCard(a.understood, a.runsOn);
      if (Object.keys(a.understood.saved ?? {}).length) onSaved();
    } catch (e) {
      drawError(`That did not work: ${e.message}`);
    }
  }

  form.addEventListener('submit', e => {
    e.preventDefault();
    const typed = input.value.trim();
    if (!typed) return input.focus();
    if (typed !== text) answers = [];
    text = typed;
    void understand();
  });

  return { focus: () => input.focus() };
}
