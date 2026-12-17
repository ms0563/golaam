// ─────────────────────────────────────────────────────────────────────────────
// Settings › Your mail: the one place a mailbox is set (board "Mail at the desk")
// ─────────────────────────────────────────────────────────────────────────────
// The user's M1a and M2a: one door for mail, under Connect, beside Your phone.
// Moved here from Settings › Background (board "One Golaam", step 1), which now
// says which mailbox the look reads and links here (scheduled.mjs
// readsYourMail). The same form, now with the sending server, filled in from
// the address for a known provider, like the reading one (the server's preset).
// Saved only once it signs in (src/services/mail/account.ts). Right after a
// save, while Golaam's look is off, the same offer to turn it on (X3a).
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';
import { HEARTBEAT_TITLE, everyText } from './scheduled.mjs';

export const MAIL_PAGE_NOTE = 'Any mailbox, with an app password. Every chat can search and read it, and draft replies in your Drafts folder. Golaam sends only after you have seen the email and said yes, whatever your mode.';

const at = (host, port, usual) => `${host}${port && port !== usual ? `:${port}` : ''}`;

/** A saved mailbox's servers and what Golaam may do with it, in one line. */
export function mailLine(account, sending) {
  if (!account) return '';
  const reads = at(account.host, account.port, 993);
  if (!sending?.host) return `${reads} · reads, drafts · no sending server: Change to add it`;
  return `${reads} · ${at(sending.host, sending.port, 465)} · reads, drafts · sends on your yes`;
}

export function createMailPanel({ $root, addError }) {
  /** What is saved ({ account, passwordSet, sending }), what is being typed, what Check said. */
  let mail = null;
  let loadError = '';
  let form = null;
  let error = '';
  let busy = false;
  let preset = null;
  /** The look's settings, for the offer after a save. */
  let heartbeat = null;
  let offer = '';

  function formHtml(saved) {
    const f = form ?? { address: '', password: '', host: '', port: '', smtpHost: '', smtpPort: '' };
    const filled = [preset?.host && !f.host ? `${preset.host} · ${preset.port}` : '', preset?.smtp?.host && !f.smtpHost ? `${preset.smtp.host} · ${preset.smtp.port}` : ''].filter(Boolean);
    return `<div class="bg-mail">` +
      `<div class="bg-row"><span>Address</span><input class="memory-input" type="text" inputmode="email" autocomplete="off" spellcheck="false" data-mail-address value="${escapeHtml(f.address)}" placeholder="you@example.com"></div>` +
      `<div class="bg-row"><span>App password</span><input class="memory-input" type="password" autocomplete="new-password" spellcheck="false" data-mail-password value="${escapeHtml(f.password)}" placeholder="${saved ? 'kept as it is if left empty' : 'abcd efgh ijkl mnop'}"></div>` +
      `<div class="bg-row"><span>Reading server</span><input class="memory-input" spellcheck="false" data-mail-host value="${escapeHtml(f.host)}" placeholder="${escapeHtml(preset?.host ?? 'imap.example.com')}"><input class="memory-input bg-port" inputmode="numeric" data-mail-port value="${escapeHtml(f.port)}" placeholder="${escapeHtml(String(preset?.port ?? 993))}"></div>` +
      `<div class="bg-row"><span>Sending server</span><input class="memory-input" spellcheck="false" data-mail-smtp-host value="${escapeHtml(f.smtpHost)}" placeholder="${escapeHtml(preset?.smtp?.host ?? 'smtp.example.com')}"><input class="memory-input bg-port" inputmode="numeric" data-mail-smtp-port value="${escapeHtml(f.smtpPort)}" placeholder="${escapeHtml(String(preset?.smtp?.port ?? 465))}"></div>` +
      (filled.length ? `<p class="bg-note">${escapeHtml(filled.join(' and '))}: filled in for this address; yours to change.</p>` : '') +
      `<div class="memory-actions"><button type="button" class="btn primary" data-mail-save${busy ? ' disabled' : ''}>${busy ? 'Checking…' : 'Check and save'}</button>${form && saved ? '<button type="button" class="btn ghost" data-mail-cancel>Cancel</button>' : ''}<span class="memory-status${error ? ' is-error' : ''}">${escapeHtml(error)}</span></div>` +
      `<p class="bg-note">An app password is a separate password your mail account makes for one app; you can take it back any time. Gmail: turn on 2-Step Verification, then make one at myaccount.google.com/apppasswords. Outlook, Yahoo, iCloud: the same, in your account's security settings. A university mailbox: ask for its IMAP and SMTP servers.</p></div>`;
  }

  function render() {
    if (!$root) return;
    if (!mail) {
      $root.innerHTML = loadError ? `<p class="memory-status">${escapeHtml(loadError)} <button type="button" class="link-btn inline" data-mail-retry>Try again</button></p>` : '<p class="memory-status">Reading…</p>';
      return;
    }
    const saved = mail.account && mail.passwordSet;
    const offerHtml = offer && heartbeat
      ? `<div class="bg-offer"><div><b>Saved.</b> Golaam can read ${escapeHtml(offer)} now.</div><div class="bg-note">Turn on “${HEARTBEAT_TITLE}”? It reads your new mail ${escapeHtml(everyText(heartbeat.everyMinutes))}, between ${escapeHtml(heartbeat.activeHours.start)} and ${escapeHtml(heartbeat.activeHours.end)}.</div><div class="memory-actions"><button type="button" class="btn primary" data-offer-on>Turn it on</button><button type="button" class="btn ghost" data-offer-no>Not now</button></div></div>`
      : '';
    const savedHtml = saved && !form
      ? `<div class="bg-mail"><div class="bg-mail-saved"><span><b>${escapeHtml(mail.account.address)}</b><br><span class="bg-note">${escapeHtml(mailLine(mail.account, mail.sending))}</span></span><button type="button" class="btn sm" data-mail-change>Change</button><button type="button" class="btn sm" data-mail-remove>Remove</button></div></div>`
      : formHtml(saved);
    $root.innerHTML = offerHtml + savedHtml + '<p class="bg-note">Reading never marks anything read, moves or deletes it. Golaam never deletes mail.</p>';
  }

  async function load() {
    if (!mail) render();
    try {
      const [m, s] = await Promise.all([fetch('/api/activity/mail').then(r => r.json()), fetch('/api/activity/scheduled').then(r => r.json()).catch(() => null)]);
      if (m?.ok) { mail = m; loadError = ''; } else loadError = m?.error || 'Your mail could not be read.';
      if (s?.ok) heartbeat = s.heartbeat;
    } catch {
      loadError = 'Your mail could not be read.';
    }
    render();
  }

  const readForm = () => ({
    address: $root.querySelector('[data-mail-address]')?.value.trim() ?? '',
    password: $root.querySelector('[data-mail-password]')?.value ?? '',
    host: $root.querySelector('[data-mail-host]')?.value.trim() ?? '',
    port: $root.querySelector('[data-mail-port]')?.value.trim() ?? '',
    smtpHost: $root.querySelector('[data-mail-smtp-host]')?.value.trim() ?? '',
    smtpPort: $root.querySelector('[data-mail-smtp-port]')?.value.trim() ?? '',
  });

  async function save() {
    const f = readForm();
    form = f;
    busy = true;
    error = '';
    render();
    let res;
    try {
      res = await fetch('/api/activity/mail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: f.address, password: f.password, host: f.host || undefined, port: f.port ? Number(f.port) : undefined, smtpHost: f.smtpHost || undefined, smtpPort: f.smtpPort ? Number(f.smtpPort) : undefined }),
      }).then(r => r.json());
    } catch {
      res = { ok: false, error: 'The mailbox could not be saved.' };
    }
    busy = false;
    if (res.ok) {
      mail = res;
      form = null;
      preset = null;
      if (heartbeat && !heartbeat.enabled) offer = res.account?.address ?? f.address;
    } else {
      // A wrong password is never kept: what you typed stays, with what the server said.
      error = res.error || 'The mailbox could not be saved.';
    }
    render();
  }

  let presetTimer = null;
  $root?.addEventListener('click', async event => {
    if (event.target.closest('[data-mail-retry]')) { void load(); return; }
    if (event.target.closest('[data-mail-save]')) { void save(); return; }
    if (event.target.closest('[data-mail-change]')) {
      const a = mail.account;
      form = { address: a.address, password: '', host: a.host, port: String(a.port ?? ''), smtpHost: a.smtpHost ?? '', smtpPort: a.smtpPort ? String(a.smtpPort) : '' };
      error = '';
      render();
      return;
    }
    if (event.target.closest('[data-mail-cancel]')) { form = null; error = ''; render(); return; }
    if (event.target.closest('[data-mail-remove]')) {
      try { mail = await fetch('/api/activity/mail', { method: 'DELETE' }).then(r => r.json()); } catch { addError('The mailbox could not be removed.'); }
      offer = '';
      render();
      return;
    }
    if (event.target.closest('[data-offer-on]')) {
      offer = '';
      try {
        const res = await fetch('/api/activity/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }) }).then(r => r.json());
        if (!res.ok) addError(res.error || 'That could not be saved.');
      } catch { addError('That could not be saved.'); }
      await load();
      return;
    }
    if (event.target.closest('[data-offer-no]')) { offer = ''; render(); }
  });
  $root?.addEventListener('input', event => {
    if (event.target.matches('[data-mail-address], [data-mail-password], [data-mail-host], [data-mail-port], [data-mail-smtp-host], [data-mail-smtp-port]')) {
      form = readForm();
      error = '';
    }
    // The usual servers for the address being typed (the server's preset): shown, never forced.
    if (event.target.matches('[data-mail-address]')) {
      clearTimeout(presetTimer);
      const address = event.target.value.trim();
      presetTimer = setTimeout(async () => {
        const found = /@.+\..+/.test(address) ? await fetch(`/api/activity/mail?preset=${encodeURIComponent(address)}`).then(r => r.json()).catch(() => null) : null;
        const next = found?.preset || found?.smtp ? { ...(found.preset ?? {}), smtp: found.smtp ?? null } : null;
        if (JSON.stringify(next) === JSON.stringify(preset)) return;
        preset = next;
        const focus = document.activeElement?.matches?.('[data-mail-address]');
        render();
        if (focus) { const el = $root.querySelector('[data-mail-address]'); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }
      }, 350);
    }
  });

  return { drawMail: load };
}
