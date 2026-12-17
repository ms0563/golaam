// ─────────────────────────────────────────────────────────────────────────────
// Your rules on the page: under the Mode in Settings › Permissions
// (board "Batch 3, drawn", C; C1a)
// ─────────────────────────────────────────────────────────────────────────────
// "Always allow" or "Never" for one kind of step and what it touches, on top
// of the mode, for every chat on both screens (routes/permissions.mjs keeps
// them; routes/own-rules.mjs is how they decide). Added here by hand or by
// "Always allow" on a question (sections/approvals.mjs); ✕ takes one off.
// The terminal's /permissions shows the same list.
// ─────────────────────────────────────────────────────────────────────────────

/** The kinds you can add by hand: [engine name, words, what to type]. */
export const RULE_KINDS = [
  ['bash', 'Run a command', 'npm test'],
  ['edit', 'Edit files in a folder', '~/Documents/notes'],
  ['read', 'Read files in a folder', '~/Documents'],
  ['webfetch', 'Fetch from a website', 'en.wikipedia.org'],
  ['websearch', 'Search the web', '(anything)'],
];

export function rulesHtml(rules, escapeHtml) {
  const rows = rules.map((r, i) =>
    `<div class="rule-row"><span class="rule-tag is-${r.action}">${r.action === 'allow' ? 'always' : 'never'}</span><span class="rule-what">${escapeHtml(r.what)}</span><code class="rule-shown">${escapeHtml(r.shown)}</code><button type="button" class="rule-off" data-rule-off="${i}" aria-label="Take this rule off" title="Take it off">✕</button></div>`).join('');
  const kinds = RULE_KINDS.map(([value, words]) => `<option value="${value}">${escapeHtml(words)}</option>`).join('');
  return '<h3 class="block-label">Your rules</h3>'
    + '<p class="section-note">On top of the mode, in every chat here and in the terminal. "Never" holds in every mode, Bypass too; "Always allow" answers only what the mode would ask you.</p>'
    + (rows ? `<div class="rule-list">${rows}</div>` : '<p class="section-note">No rules yet. "Always allow" on a question adds one, or add one here.</p>')
    + `<form class="rule-add" id="rule-add"><select id="rule-kind" aria-label="What kind of step">${kinds}</select>`
    + `<input id="rule-pattern" type="text" placeholder="${escapeHtml(RULE_KINDS[0][2])}" aria-label="What it covers" spellcheck="false">`
    + '<select id="rule-action" aria-label="Always or never"><option value="allow">Always allow</option><option value="deny">Never</option></select>'
    + '<button type="submit" class="btn">Add</button></form>';
}

/** The page's part: refresh() when Settings opens; adds and takes off as you click. */
export function createPermissionRules({ $box, escapeHtml, addError, fetchImpl = (...a) => fetch(...a) }) {
  let rules = [];
  const draw = () => { $box.innerHTML = rulesHtml(rules, escapeHtml); };
  async function send(url, body) {
    try {
      const data = await (await fetchImpl(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) })).json();
      if (data.ok) { rules = data.rules; draw(); }
      else addError(data.error ?? 'That rule was not kept.');
      return data.ok;
    } catch (err) {
      addError(`Your rules could not be read: ${err?.message ?? err}`);
      return false;
    }
  }
  $box.addEventListener('click', e => {
    const off = e.target.closest?.('[data-rule-off]');
    const rule = off && rules[Number(off.dataset.ruleOff)];
    if (rule) void send('/api/permissions/remove', { kind: rule.kind, pattern: rule.pattern, action: rule.action });
  });
  $box.addEventListener('change', e => {
    if (e.target.id !== 'rule-kind') return;
    const kind = RULE_KINDS.find(k => k[0] === e.target.value);
    const input = $box.querySelector('#rule-pattern');
    if (kind && input) input.placeholder = kind[2];
  });
  $box.addEventListener('submit', async e => {
    e.preventDefault();
    const kind = $box.querySelector('#rule-kind')?.value;
    const pattern = $box.querySelector('#rule-pattern')?.value ?? '';
    const action = $box.querySelector('#rule-action')?.value;
    await send('/api/permissions', { kind, pattern, action });
  });
  return { refresh: () => send('/api/permissions') };
}
