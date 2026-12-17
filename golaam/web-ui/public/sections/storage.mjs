// ─────────────────────────────────────────────────────────────────────────────
// Storage: what is using the disk, and the few things safe to remove
// ─────────────────────────────────────────────────────────────────────────────
// A Settings tab beside Usage, because both answer "what is this costing me" —
// one in tokens, the other in gigabytes. Numbers come from /api/storage, which
// walks the config home once and caches for a minute.
//
// Two kinds of row, and the difference is the point:
//
//   a group with items    can be opened, and each item removed
//   a group without them  is reported and nothing else
//
// The second kind is not an oversight. "What is using my disk" deserves a
// complete answer, so the Python environment, the transcripts and the user's
// own job-search documents are all measured and named here — and none of them
// grows a delete button, because the server refuses those shapes anyway.
// ─────────────────────────────────────────────────────────────────────────────

import { bytesFmt, escapeHtml } from '../chat-format.mjs';

export function createStoragePanel({ $total, $groups, $home, addError }) {
  let data = null;
  /** Which groups the user has opened. Kept across redraws after a delete. */
  const openGroups = new Set();

  /** A bar showing this group's share of the whole, so sizes compare at a glance. */
  function shareOf(bytes) {
    if (!data?.total) return 0;
    return Math.max(2, Math.round((bytes / data.total) * 100));
  }

  function groupRow(group) {
    const removable = (group.items ?? []).filter(i => i.removable);
    const isOpen = openGroups.has(group.id);
    const items = removable
      .map(
        item =>
          `<li class="storage-item">` +
          `<span class="storage-item-label" title="${escapeHtml(item.path)}">${escapeHtml(item.label)}` +
          // Whether this can be got back. The difference between deleting
          // stock clips a URL list can restore and deleting someone's own
          // camera footage is the whole reason footage is offered at all.
          (item.note ? `<span class="storage-item-note">${escapeHtml(item.note)}</span>` : '') +
          `</span>` +
          `<span class="storage-item-size">${escapeHtml(bytesFmt(item.bytes))}</span>` +
          `<button type="button" class="storage-del" data-path="${escapeHtml(item.path)}" ` +
          `aria-label="Remove ${escapeHtml(item.label)}">&#215;</button>` +
          `</li>`,
      )
      .join('');

    return (
      `<div class="storage-group${isOpen ? ' is-open' : ''}" data-group="${escapeHtml(group.id)}">` +
      `<div class="storage-head">` +
      (removable.length
        ? `<button type="button" class="storage-toggle" aria-expanded="${isOpen}">` +
          `<span class="storage-caret">&#9656;</span>${escapeHtml(group.label)}</button>`
        : `<span class="storage-label">${escapeHtml(group.label)}</span>`) +
      `<span class="storage-size">${escapeHtml(bytesFmt(group.bytes))}</span>` +
      `</div>` +
      `<div class="storage-bar"><span style="width:${shareOf(group.bytes)}%"></span></div>` +
      (group.hint ? `<p class="storage-hint">${escapeHtml(group.hint)}</p>` : '') +
      (removable.length ? `<ul class="storage-items"${isOpen ? '' : ' hidden'}>${items}</ul>` : '') +
      `</div>`
    );
  }

  function render() {
    if (!data) return;
    $total.textContent =
      `${bytesFmt(data.total)} in all. Everything Golaam keeps lives in one folder, ` +
      `and only a few things here can be removed from this panel.`;
    $groups.innerHTML = data.groups.map(groupRow).join('');
    if ($home) $home.textContent = data.home;
  }

  async function drawStorage({ fresh = false } = {}) {
    if (!data) $total.textContent = 'Measuring…';
    try {
      const res = await fetch(`/api/storage${fresh ? '?fresh=1' : ''}`);
      data = await res.json();
      render();
    } catch (error) {
      $total.textContent = 'Could not measure what is on disk.';
      addError?.(error instanceof Error ? error.message : String(error));
    }
  }

  // Opening a group is remembered, so a delete does not collapse what you were
  // working through.
  $groups.addEventListener('click', event => {
    const toggle = event.target.closest?.('.storage-toggle');
    if (!toggle) return;
    const id = toggle.closest('.storage-group')?.dataset.group;
    if (!id) return;
    if (openGroups.has(id)) openGroups.delete(id);
    else openGroups.add(id);
    render();
  });

  /** Two clicks, as everywhere else that destroys something. */
  function disarm(except) {
    for (const button of $groups.querySelectorAll('.storage-del.is-armed')) {
      if (button === except) continue;
      button.classList.remove('is-armed');
      button.textContent = '×';
    }
  }

  $groups.addEventListener('click', async event => {
    const button = event.target.closest?.('.storage-del');
    if (!button) {
      disarm(null);
      return;
    }
    const target = button.dataset.path;
    if (!target) return;
    if (!button.classList.contains('is-armed')) {
      disarm(button);
      button.classList.add('is-armed');
      button.textContent = 'Remove?';
      return;
    }
    button.disabled = true;
    button.textContent = '…';
    try {
      const res = await fetch(`/api/storage?path=${encodeURIComponent(target)}`, { method: 'DELETE' });
      const result = await res.json().catch(() => ({}));
      if (!result.removed) throw new Error(result.note || 'the server refused');
      // Re-measure rather than subtract: the server just cleared its cache, and
      // guessing the new total would drift from what is actually on disk.
      await drawStorage({ fresh: true });
    } catch (error) {
      button.disabled = false;
      button.classList.remove('is-armed');
      button.textContent = '×';
      addError?.(`Could not remove that: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  return { drawStorage };
}
