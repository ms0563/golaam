// ─────────────────────────────────────────────────────────────────────────────
// Settings > Accounts & models > Add a provider: every provider Golaam's engine
// knows (board "golaam-next: every provider", OK'd 2026-10-06)
// ─────────────────────────────────────────────────────────────────────────────
// A search over GET /api/connections/catalog (golaam/keys/catalog.mjs):
// Popular, then A to Z, then the user's own (the OpenAI-compatible form). A
// provider opens its own fields: the same key form the rows use, saving to the
// same .env. One connected by an account (GitHub Copilot) points to its row
// under Accounts. Drawn in the fallback card's frame (perm-overlay).
// ─────────────────────────────────────────────────────────────────────────────

/**
 * What the list shows for a search: with nothing typed, {popular, rest}; with
 * words, every provider whose name or id has them all, as one list. Pure.
 */
export function filterCatalog(entries, query = '') {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return { popular: entries.filter(e => e.popular), rest: entries.filter(e => !e.popular) };
  const hay = e => `${e.name} ${e.id}`.toLowerCase();
  return { popular: [], rest: entries.filter(e => words.every(w => hay(e).includes(w))) };
}

/** "Key", "2 settings", "Sign in", "Sign in or key": how a provider connects, in the list. */
export function howLabel(entry) {
  if (entry.how === 'account') return 'Sign in';
  if (entry.account) return 'Sign in or key';
  if (entry.how === 'settings') return `${entry.keys.length} settings`;
  return 'Key';
}

/** "4 models", "1 model". */
export const modelsText = n => `${n} model${n === 1 ? '' : 's'}`;

/**
 * @param {object} deps
 *   keyForm(row, {onSaved}) -> the rows' key form for {label, keys, keyPage}
 *   customForm({onSaved}) -> the OpenAI-compatible form
 *   toAccount(entry) -> closes and shows the account's row (show({ toAccount }) puts another for one opening:
 *     the first setup sends sign-ins to its own "I already pay" screen)
 */
export function createProviderPicker({ keyForm, customForm, toAccount }) {
  const $overlay = document.getElementById('pv-overlay');
  const $search = document.getElementById('pv-search');
  const $list = document.getElementById('pv-list');
  const $detail = document.getElementById('pv-detail');
  const $close = document.getElementById('pv-close');
  let entries = null;
  let toAccountNow = toAccount;
  let lastFocus = null;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function close() {
    if (!$overlay || $overlay.hidden) return;
    $overlay.hidden = true;
    lastFocus?.focus?.();
  }

  function item(entry) {
    const button = el('button', 'fb-option pv-item');
    button.type = 'button';
    const left = el('span', 'pv-item-main');
    left.append(el('span', 'pv-name', entry.name), el('span', 'pv-meta', modelsText(entry.models)));
    const right = el('span', entry.connected ? 'pv-how is-on' : 'pv-how', entry.connected ? 'connected' : howLabel(entry));
    button.append(left, right);
    button.addEventListener('click', () => open(entry));
    return button;
  }

  function group(label, list) {
    if (!list.length) return [];
    return [el('div', 'eyebrow pv-group', label), ...list.map(item)];
  }

  function drawList() {
    $detail.hidden = true;
    $detail.textContent = '';
    $list.hidden = false;
    $search.hidden = false;
    $list.textContent = '';
    if (!entries) {
      $list.append(el('p', 'pv-note', 'Reading the list… (the first time after a start it can take half a minute)'));
      return;
    }
    const { popular, rest } = filterCatalog(entries, $search.value);
    const searching = Boolean($search.value.trim());
    $list.append(
      ...group('Popular', popular),
      ...group(searching ? `${rest.length} found` : `All providers, A to Z (${entries.length})`, rest),
    );
    const own = el('button', 'fb-option pv-item');
    own.type = 'button';
    const ownMain = el('span', 'pv-item-main');
    ownMain.append(el('span', 'pv-name', 'Custom provider'), el('span', 'pv-meta', 'Any OpenAI-compatible API: a name, its base URL and a model'));
    own.append(ownMain, el('span', 'pv-how', 'Form'));
    own.addEventListener('click', () => openCustom());
    $list.append(el('div', 'eyebrow pv-group', 'Your own'), own);
  }

  function backToList() {
    drawList();
    $search.focus();
  }

  function detailHead(title, meta) {
    const head = el('div', 'pv-detail-head');
    head.append(el('h3', 'pv-title', title), el('span', 'pv-meta', meta));
    return [head];
  }

  function done(text) {
    $detail.textContent = '';
    const ok = el('p', 'pv-ok', text);
    const finish = el('button', 'btn primary', 'Done');
    finish.type = 'button';
    finish.addEventListener('click', close);
    $detail.append(ok, finish);
    finish.focus();
  }

  function open(entry) {
    if (entry.how === 'account') {
      close();
      toAccountNow(entry);
      return;
    }
    $list.hidden = true;
    $search.hidden = true;
    $detail.hidden = false;
    $detail.textContent = '';
    $detail.append(...detailHead(entry.name, `${modelsText(entry.models)}${entry.connected ? ' · connected' : ''}`));
    if (entry.account) {
      const alt = el('p', 'pv-note');
      const go = el('button', 'link-btn inline', 'its row under Accounts');
      go.type = 'button';
      go.addEventListener('click', () => { close(); toAccountNow(entry); });
      alt.append(`Or sign in with your ${entry.id === 'openai' ? 'ChatGPT' : ''} plan instead: `, go, '.');
      $detail.append(alt);
    }
    if (entry.doc) {
      const docs = el('a', 'pv-doc', `${entry.name}’s docs ↗`);
      docs.href = entry.doc;
      docs.target = '_blank';
      docs.rel = 'noopener noreferrer';
      $detail.append(docs);
    }
    const form = keyForm({ label: entry.name, keys: entry.keys, keyPage: entry.keyPage }, {
      saveLabel: 'Connect',
      cancelLabel: 'Back',
      onCancel: backToList,
      onSaved: () => done(`${entry.name} is connected · ${modelsText(entry.models)}, now in the model picker at the top.`),
    });
    $detail.append(form);
    $detail.append(el('p', 'pv-note', 'Saved to Golaam’s .env on this computer, like every key, and never shown again. Golaam restarts its engine once (a few seconds) so it is read.'));
    form.querySelector('input')?.focus();
  }

  function openCustom() {
    $list.hidden = true;
    $search.hidden = true;
    $detail.hidden = false;
    $detail.textContent = '';
    $detail.append(...detailHead('Custom provider', 'any OpenAI-compatible API'));
    const form = customForm({ onCancel: backToList, onSaved: label => done(`${label} is saved. Pick it in the Provider menu at the top.`) });
    $detail.append(form);
    form.querySelector('input')?.focus();
  }

  async function show({ toAccount: here = null } = {}) {
    if (!$overlay) return;
    toAccountNow = here ?? toAccount;
    lastFocus = document.activeElement;
    $search.value = '';
    $overlay.hidden = false;
    drawList();
    $search.focus();
    const answer = await fetch('/api/connections/catalog').then(r => r.json()).catch(() => null);
    entries = answer?.ok ? answer.providers : entries;
    if (!entries) {
      $list.textContent = '';
      $list.append(el('p', 'pv-note', answer?.error ?? 'Golaam could not read the provider list. Close this and try again.'));
      return;
    }
    if ($detail.hidden) drawList();
  }

  $search?.addEventListener('input', drawList);
  $close?.addEventListener('click', close);
  $overlay?.addEventListener('click', e => { if (e.target === $overlay) close(); });
  $overlay?.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); close(); } });

  return { show, close };
}
