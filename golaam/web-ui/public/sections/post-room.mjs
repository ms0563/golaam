// ─────────────────────────────────────────────────────────────────────────────
// Ready to post: what Golaam packed for one finished thing (slice 4e)
// ─────────────────────────────────────────────────────────────────────────────
// Board 3's "Ready to post", made lean (the user, 2026-11-21: "one sentence in,
// finished posts out"; places, the checks bar and real uploads come later).
// A page of Studio's, as the Edit room is: every file by shape, the covers to
// test, and the words in your voice, each with Copy; Send to my phone sends a
// file through Settings › Your phone. Nothing is posted by Golaam.
//
// One road: the kit is what Golaam's ReadyToPost tool saved in the project
// (kits/<name>.kit.json, read with the project: GET /api/studio/projects/<id>);
// the phone is the phone link's own door (POST /api/activity/telegram, send);
// Show in folder is Made's (POST /api/gallery/reveal). The chat's box sits in the
// words' column; asking here keeps you here (chat.js), with a note naming the kit.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

const SHAPE_WORDS = { tall: 'Tall · 9:16', portrait: 'Portrait · 4:5', square: 'Square · 1:1', wide: 'Wide · 16:9' };

// ---------- pure parts (tested in post-room.test.mjs) ----------

/** A file's shape, said plainly; a file without one, by its kind. */
export function shapeWords(file) {
  if (file.shape && SHAPE_WORDS[file.shape]) return SHAPE_WORDS[file.shape];
  return isVideo(file.path) ? 'Video' : isPicture(file.path) ? 'Picture' : 'File';
}
export const isVideo = p => /\.(mp4|mov|m4v|webm)$/i.test(String(p));
export const isPicture = p => /\.(png|jpe?g|webp|gif)$/i.test(String(p));

/** The words that go with a file to the phone: the caption, then the hashtags. */
export function phoneWords(kit) {
  return [kit.caption, (kit.hashtags ?? []).join(' ')].filter(Boolean).join('\n\n');
}

/** The note a message sent from here starts with, so Golaam knows which kit (shown as sent). */
export function postNote(kit) {
  return `[Ready to post · ${kit.forRel || kit.name}]`;
}

/** A finished thing: an edit, a clip, a finished video, or a picture that passed /studio's check (final/). */
const finished = item => !!item.story && (['edit', 'clip', 'render'].includes(item.story.how) || (item.story.how === 'picture' && item.story.final === true));

/**
 * A project's Kit tab: every kit Golaam packed (a video's, a picture's, an album's), then each finished
 * thing not in a kit yet (newest first). Film R (2026-11-27): a kit for a picture had no row, so Ready
 * to post could not be opened for photos. A kit whose own file is not in Made's list stands for itself.
 */
export function packable(items, kits) {
  const rows = kits.map(kit => ({
    item: items.find(item => samePath(kit.for, item.path))
      ?? { path: kit.for, name: String(kit.for).split(/[\\/]/).pop(), kind: isPicture(kit.for) ? 'picture' : isVideo(kit.for) ? 'video' : 'file' },
    kit,
  }));
  const packed = path => kits.some(k => samePath(k.for, path) || (k.files ?? []).some(f => samePath(f.path, path)));
  for (const item of items) if (finished(item) && !packed(item.path)) rows.push({ item, kit: null });
  return rows;
}

/** The picture a Kit row shows: its own if it is one, else the kit's first cover or picture; none for a video alone. */
export function kitPicture(kit, item) {
  if (item?.kind === 'picture') return item.path;
  return (kit?.covers ?? []).find(isPicture) ?? (kit?.files ?? []).map(f => f.path).find(isPicture) ?? null;
}

function samePath(a, b) {
  const clean = p => {
    const s = String(p || '').replace(/\\/g, '/');
    return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
  };
  return !!a && clean(a) === clean(b);
}

/** The ask "Make it ready to post" puts in the box: plain words; the model does the rest. */
export function packAsk(item) {
  const name = item.story?.from ? `${item.name} (from ${item.story.from})` : item.name;
  if (item.kind === 'picture') return `Make ${name} ready to post: the sizes it needs and the words in my voice`;
  return `Make ${name} ready to post: the shapes it needs, two or three covers to test, and the words in my voice`;
}

// ---------- the page ----------

/**
 * @param {{ token: string, onClose: () => void, changed?: () => void,
 *   addError?: (m: string) => void, onTurn: (fn: (kind: string) => void) => void }} options
 */
export function createPostRoom({ token: TOKEN, onClose, changed = () => {}, addError, onTurn }) {
  const $room = document.getElementById('studio-post');
  if (!$room) return { open: async () => {}, close() {}, isOpen: () => false, shown() {}, note: () => '', hint: '' };
  const src = (kind, path) => `/api/${kind}?path=${encodeURIComponent(path)}&token=${encodeURIComponent(TOKEN)}`;
  const s = { open: false, project: null, kitName: '', kit: null };

  async function load() {
    const detail = await fetch(`/api/studio/projects/${encodeURIComponent(s.project.id)}`).then(r => r.json()).catch(() => null);
    s.kit = (detail?.project?.kits ?? []).find(k => k.name === s.kitName) ?? null;
  }

  async function open({ project, kitName }) {
    Object.assign(s, { open: true, project, kitName, kit: null });
    await load();
    draw();
    shown(true);
  }

  function close() {
    s.open = false;
    shown(false);
    onClose();
  }

  function shown(on) {
    $room.hidden = !(on && s.open);
    changed();
  }

  function fileCard(file, i) {
    const frame = isVideo(file.path)
      ? `<video src="${escapeHtml(src('video', file.path))}#t=0.5" preload="metadata" muted playsinline></video>`
      : isPicture(file.path) ? `<img src="${escapeHtml(src('image', file.path))}" alt="">` : '';
    return `<div class="post-shape"><div class="post-shape-head"><b>${escapeHtml(shapeWords(file))}</b><span class="studio-dim studio-small">${escapeHtml(file.rel || file.path.split(/[\\/]/).pop())}</span></div>`
      + `<div class="post-shape-body"><div class="post-frame ${escapeHtml(file.shape || 'wide')}">${frame}</div>`
      + `<div class="post-shape-side">${file.note ? `<p class="studio-dim">${escapeHtml(file.note)}</p>` : ''}`
      + `<div class="post-acts"><button type="button" class="btn" data-phone="${i}">Send to my phone</button><button type="button" class="btn ghost" data-reveal="${i}">Show in folder</button></div></div></div></div>`;
  }

  function copyRow(label, text, key) {
    return `<div class="post-word"><div class="edit-row"><span class="studio-dim studio-small">${escapeHtml(label)}</span><button type="button" class="link-btn inline" data-copy="${key}">Copy</button></div><p>${escapeHtml(text)}</p></div>`;
  }

  let files = [];
  let copies = {};
  function draw() {
    const kit = s.kit;
    const head = `<div class="edit-head"><div class="edit-head-left"><button type="button" class="link-btn" data-pr="back">‹ ${escapeHtml(s.project.name)}</button><strong class="edit-title">Ready to post</strong><span class="chip edit-pill">${escapeHtml(kit?.forRel || s.kitName)}</span></div></div>`;
    if (!kit) {
      $room.innerHTML = `${head}<div class="post-empty"><p class="section-empty">This kit is not there any more. Ask Golaam to make it ready to post again.</p></div>`;
      return;
    }
    files = [...kit.files.map(f => ({ ...f })), ...kit.covers.map(path => ({ path, cover: true }))];
    copies = {};
    const words = [];
    kit.titles.forEach((t, i) => { copies[`t${i}`] = t; });
    if (kit.caption) { copies.caption = kit.caption; words.push(copyRow('Short caption', kit.caption, 'caption')); }
    if (kit.description) { copies.description = kit.description; words.push(copyRow('Longer description', kit.description, 'description')); }
    if (kit.hashtags.length) { copies.hashtags = kit.hashtags.join(' '); words.push(copyRow('Hashtags', copies.hashtags, 'hashtags')); }
    kit.alt.forEach((a, i) => { copies[`a${i}`] = a.text; words.push(copyRow(`Alt text · ${a.path.split(/[\\/]/).pop()}`, a.text, `a${i}`)); });
    if (kit.sponsor) { copies.sponsor = kit.sponsor; words.push(copyRow('Paid partnership, said where it must be seen', kit.sponsor, 'sponsor')); }
    const covers = kit.covers.length
      ? `<div class="post-shape"><div class="post-shape-head"><b>Covers to test</b><span class="studio-dim studio-small">Each one's prompt is in Made</span></div><div class="post-covers">${kit.covers.map((c, k) => `<button type="button" class="post-frame wide post-cover" data-phone="${kit.files.length + k}" title="Send to my phone"><img src="${escapeHtml(src('image', c))}" alt=""></button>`).join('')}</div><span class="studio-dim studio-small">Press one to send it to your phone.</span></div>`
      : '';
    $room.innerHTML = `${head}<div class="edit-body">`
      + `<div class="edit-left"><p class="post-sub">By shape, for anywhere. Nothing goes out without you: send it to your phone, or copy the words.</p>`
      + `${kit.files.map(fileCard).join('') || '<p class="section-empty">No files in this kit.</p>'}${covers}<p class="studio-dim studio-small post-said" data-pr="said" hidden></p></div>`
      + `<div class="edit-right"><span class="studio-kind">The words, in your voice</span>`
      + (kit.titles.length ? `<span class="studio-dim studio-small">Titles to test · press one to copy it</span><div class="chip-row">${kit.titles.map((t, i) => `<button type="button" class="chip" data-copy="t${i}">${escapeHtml(t)}</button>`).join('')}</div>` : '')
      + `<div class="post-words-list">${words.join('') || '<p class="studio-dim">No words yet. Ask Golaam below.</p>'}</div></div></div>`;
  }

  function say(text) {
    const $said = $room.querySelector('[data-pr="said"]');
    if (!$said) return;
    $said.hidden = false;
    $said.textContent = text;
  }

  $room.addEventListener('click', async event => {
    const t = event.target;
    if (t.closest?.('[data-pr="back"]')) { close(); return; }
    const copy = t.closest?.('[data-copy]');
    if (copy) {
      const text = copies[copy.dataset.copy] ?? '';
      try { await navigator.clipboard.writeText(text); say('Copied.'); } catch { say('Could not copy here: select the words and copy them.'); }
      return;
    }
    const phone = t.closest?.('[data-phone]');
    if (phone) {
      const file = files[Number(phone.dataset.phone)];
      if (!file) return;
      say(`Sending ${file.path.split(/[\\/]/).pop()} to your phone…`);
      const sent = await fetch('/api/activity/telegram', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send', path: file.path, caption: file.cover ? '' : phoneWords(s.kit) }),
      }).then(r => r.json()).catch(() => null);
      say(sent?.ok ? `Sent ${file.path.split(/[\\/]/).pop()} to your phone.` : sent?.error || 'It did not go: is Golaam still running?');
      return;
    }
    const reveal = t.closest?.('[data-reveal]');
    if (reveal) {
      const file = files[Number(reveal.dataset.reveal)];
      if (!file) return;
      const res = await fetch(`/api/gallery/reveal?path=${encodeURIComponent(file.path)}`, { method: 'POST' }).then(r => r.json()).catch(() => null);
      if (!res?.ok) addError?.(res?.error || 'Could not show it in its folder.');
    }
  });

  // Golaam's answer from here may have changed the kit: read it again when the turn ends.
  onTurn(kind => { if (kind === 'idle' && s.open) void load().then(draw); });

  return {
    open,
    close,
    isOpen: () => s.open,
    hint: 'Or tell Golaam: "make the caption shorter"…',
    shown,
    note: () => (s.kit ? postNote(s.kit) : `[Ready to post · ${s.kitName}]`),
  };
}
