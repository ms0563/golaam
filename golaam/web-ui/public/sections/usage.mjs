// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's plan usage: the strip in the status bar, its card, and Settings → Usage
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). It reads whatever the provider
// reports through /api/usage (routes/lists.mjs), plus what this chat has spent.
//
// The page hands it the provider picker, currentSessionId() (the chat's id
// changes with "+ New chat"), and toggleConnPop (the status bar opens one card
// at a time). It gets back refreshUsage, drawSettingsUsage and toggleUsagePanel.
// The four helpers that need no page are exported for usage.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import {
  bucketValue,
  escapeHtml,
  formatTokens,
  formatUsd,
  severity,
} from '../chat-format.mjs';

/** "in 4 hr 46 min" / "Tue 2:00 AM" — whichever a person would actually say. */
export function describeReset(iso) {
  if (!iso) return '';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const ms = at.getTime() - Date.now();
  if (ms <= 0) return 'Resets shortly';
  const mins = Math.round(ms / 60000);
  // Under a day, a countdown is what you want; beyond that, a wall-clock time
  // is easier to plan around than "in 37 hr".
  if (mins < 60) return `Resets in ${mins} min`;
  if (mins < 24 * 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `Resets in ${h} hr${m ? ` ${m} min` : ''}`;
  }
  return `Resets ${at.toLocaleString([], {
    weekday: 'short', hour: 'numeric', minute: '2-digit',
  })}`;
}

/** The bar's words for a provider with no meters. The card has the full sentence. */
export function shortUsageNote(note) {
  if (!note) return 'no usage limits';
  if (/unavailable|refresh|could not|failed/i.test(note)) return 'usage unavailable';
  if (/does not publish|no limits|not report|publishes no/i.test(note)) return 'no usage limits';
  return 'usage';
}

/** "5-hour limit" → "5h", "Weekly · all models" → "week": the bar is one glance. */
export function shortBucketLabel(label) {
  const base = label.replace(/ · .*$/, '').trim();
  const hours = base.match(/^(\d+)[- ]hour/i);
  if (hours) return `${hours[1]}h`;
  if (/^weekly/i.test(base)) return 'week';
  if (/^daily/i.test(base)) return 'day';
  if (/^monthly/i.test(base)) return 'month';
  return base.toLowerCase();
}

/** One row per bucket, as the usage card and Settings → Usage both show them. */
export function usageRowsHtml(buckets) {
  return buckets
    .map(b => {
      const sev = severity(b.percent);
      const reset = describeReset(b.resetsAt);
      // A bucket with no percentage still gets a row, just no bar: the number
      // is real, the ceiling is not, and an empty bar would imply one.
      const bar = typeof b.percent === 'number'
        ? `<div class="up-bar ${sev}"><i style="width:${b.percent}%"></i></div>`
        : '';
      return `<div class="up-row">
        <div class="top">
          <span class="label">${escapeHtml(b.label)}</span>
          <span class="val">${escapeHtml(bucketValue(b))}</span>
        </div>
        ${bar}
        ${b.hint ? `<div class="up-reset">${escapeHtml(b.hint)}</div>` : ''}
        ${reset ? `<div class="up-reset">${escapeHtml(reset)}</div>` : ''}
      </div>`;
    })
    .join('');
}

/**
 * Draws the usage strip, its card, and Settings → Usage.
 * @param {{ $providerSelect: HTMLSelectElement, currentSessionId: () => string, toggleConnPop: (open?: boolean) => void }} page
 */
export function createUsage({ $providerSelect, currentSessionId, toggleConnPop }) {
  // ═══════════════════════════════════════════════════════════════════════════
  // Plan usage
  //
  // The strip reads whatever the provider reports. Nothing here is
  // Anthropic-shaped: a bucket is {label, percent, used, limit, unit, resetsAt}
  // and providers supply different numbers of them with different units, so the
  // UI renders a list rather than named fields. Anthropic has 5-hour and weekly;
  // Groq's window is seconds; OpenRouter's is a dollar balance; NVIDIA has none.
  // ═══════════════════════════════════════════════════════════════════════════
  const $usageStrip = document.getElementById('usage-strip');
  const $usagePanel = document.getElementById('usage-panel');
  const $usageDock = document.getElementById('usage-dock');

  let usageState = null;

  function renderUsage(data) {
    usageState = data;
    const buckets = data.buckets ?? [];
    const session = data.session ?? { usd: 0, inputTokens: 0, outputTokens: 0 };

    // Only truly nothing — no buckets, no plan, no note, nothing spent — hides
    // the dock. A provider that reports no limits still has something to say,
    // and hiding it made switching to NVIDIA look like the feature had broken
    // rather than like the provider publishes nothing. Reported exactly that way.
    if (!buckets.length && !data.plan && !data.note && !session.turns) {
      // Nothing to say about usage: the meters go, the status bar stays — it
      // also names who is answering and holds Connections.
      $usageStrip.hidden = true;
      // Clear the previous provider's text as well as hiding the strip: switching
      // to a provider that reports nothing otherwise left the last one's plan
      // sitting in the DOM, ready to reappear the moment the strip is shown
      // again for an unrelated reason.
      document.getElementById('us-plan').textContent = '';
      document.getElementById('us-buckets').innerHTML = '';
      document.getElementById('us-session').textContent = '';
      toggleUsagePanel(false);
      drawSettingsUsage();
      return;
    }
    $usageStrip.hidden = false;

    document.getElementById('us-plan').textContent = data.plan ?? '';

    // The strip shows only buckets with a real percentage — a spend total with
    // no ceiling has no meter to draw, and belongs in the panel where it can be
    // labelled properly.
    const measurable = buckets.filter(b => typeof b.percent === 'number');
    const worst = measurable.reduce((a, b) => (b.percent > (a?.percent ?? -1) ? b : a), null);
    $usageStrip.classList.toggle('hot', severity(worst?.percent) === 'hot');

    document.getElementById('us-buckets').innerHTML = measurable.length
      ? measurable
          .map(b => {
            const sev = severity(b.percent);
            return `<span class="us-item">
              <span class="k">${escapeHtml(shortBucketLabel(b.label))}</span>
              <span class="us-meter ${sev}"><i style="width:${b.percent}%"></i></span>
              <span class="v">${b.percent}%</span>
            </span>`;
          })
          .join('')
      // No meters to draw: say why, on the strip itself. A provider that
      // publishes nothing is a fact worth stating, not a reason to go blank.
      // Two words on the bar; the whole sentence is in the card it opens.
      : `<span class="us-item us-note" title="${escapeHtml(data.note ?? '')}"><span class="k">${escapeHtml(shortUsageNote(data.note))}</span></span>`;

    const tokens = (session.inputTokens ?? 0) + (session.outputTokens ?? 0);
    document.getElementById('us-session').textContent = session.turns
      ? `SESSION ${formatUsd(session.usd)}${tokens ? ` · ${formatTokens(tokens)} tok` : ''}`
      : '';

    if (usagePanelOpen()) renderUsagePanel();
    drawSettingsUsage();
  }

  /** Settings → Usage: the card's rows, with room to read them. */
  function drawSettingsUsage() {
    const host = document.getElementById('settings-usage');
    if (!host) return;
    const data = usageState;
    const provider = $providerSelect.options[$providerSelect.selectedIndex]?.textContent ?? '';
    if (!data || (!(data.buckets ?? []).length && !data.note && !data.plan)) {
      host.innerHTML = `<p class="section-note">${escapeHtml(provider || 'This provider')} reports no usage limits.</p>`;
      return;
    }
    const session = data.session ?? {};
    const tokens = (session.inputTokens ?? 0) + (session.outputTokens ?? 0);
    host.innerHTML =
      `<div class="settings-usage-head"><b>${escapeHtml(provider)}</b>`
      + `${data.plan ? `<span class="up-plan">${escapeHtml(data.plan)}</span>` : ''}</div>`
      + usageRowsHtml(data.buckets ?? [])
      + (data.note ? `<p class="up-note">${escapeHtml(data.note)}</p>` : '')
      + `<div class="up-foot"><span>This session</span><b>${formatUsd(session.usd ?? 0)}`
      + `${tokens ? ` · ${formatTokens(tokens)} tok` : ''}</b></div>`;
  }

  function renderUsagePanel() {
    const data = usageState;
    if (!data) return;
    const buckets = data.buckets ?? [];
    const session = data.session ?? { usd: 0, inputTokens: 0, outputTokens: 0 };

    document.getElementById('up-title').textContent =
      $providerSelect.options[$providerSelect.selectedIndex]?.textContent ?? 'Usage';
    document.getElementById('up-plan').textContent = data.plan ?? '';

    document.getElementById('up-rows').innerHTML = usageRowsHtml(buckets);

    const $note = document.getElementById('up-note');
    $note.textContent = data.note ?? '';
    $note.hidden = !data.note;

    const tokens = (session.inputTokens ?? 0) + (session.outputTokens ?? 0);
    document.getElementById('up-session').textContent =
      `${formatUsd(session.usd)}${tokens ? ` · ${formatTokens(tokens)} tok` : ''}`;
  }

  async function refreshUsage({ fresh = false } = {}) {
    if (!$usageStrip) return;
    try {
      const qs = new URLSearchParams({
        provider: $providerSelect.value || 'local',
        sessionId: currentSessionId(),
      });
      if (fresh) qs.set('fresh', '1');
      const res = await fetch(`/api/usage?${qs}`);
      renderUsage(await res.json());
    } catch {
      // Usage is reference material, not part of the conversation. A failure
      // leaves the last known values rather than replacing them with an error.
    }
  }

  function usagePanelOpen() {
    return $usageDock?.classList.contains('open') ?? false;
  }

  function toggleUsagePanel(force) {
    if (!$usageDock) return;
    const open = force ?? !usagePanelOpen();
    // Content is rendered BEFORE opening: the panel animates to its natural
    // height, so it has to have that height already.
    if (open) {
      renderUsagePanel();
      toggleConnPop(false);   // one card open at a time
    }
    $usagePanel.hidden = !open;
    $usageDock.classList.toggle('open', open);
    document.body.classList.toggle('usage-open', open);
    $usageStrip.setAttribute('aria-expanded', String(open));
    // No height measuring: the panel is a card anchored above the dock's corner,
    // so nothing else in the layout has to move out of its way.
  }

  $usageStrip?.addEventListener('click', e => { e.stopPropagation(); toggleUsagePanel(); });
  // Click-away and Escape, like every other dismissible surface here.
  document.addEventListener('click', e => {
    if (!usagePanelOpen()) return;
    // The whole dock, not just the panel: a click on the strip is handled by its
    // own listener and must not also count as clicking away.
    if (!$usageDock.contains(e.target)) toggleUsagePanel(false);
  });
  document.addEventListener('keydown', e => {
    // The key is used: the chat's Esc then stops no answer (break-it H1).
    if (e.key === 'Escape' && usagePanelOpen()) { e.preventDefault(); toggleUsagePanel(false); }
  });
  $providerSelect?.addEventListener('change', () => refreshUsage());

  return { refreshUsage, drawSettingsUsage, toggleUsagePanel };
}
