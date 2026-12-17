// ─────────────────────────────────────────────────────────────────────────────
// Made: what Golaam produced, as the second tab of the chats popover
// ─────────────────────────────────────────────────────────────────────────────
// Items come from /api/gallery, which reads the three directories MakePicture,
// MakeVideo and MakeSpeech write into, plus the sidecar each one now leaves
// beside its file, and what Golaam made by EDITING (every Studio project's
// edits, clips and finished videos, and ordinary chats' edits and clips;
// web-ui/studio-projects.mjs madeByEditing), each with its project and story.
// It is ONE list with Studio's Library (decisions/0004; the user, 2026-11-20:
// Made and Studio "should be connected"): the grid ends with a link there, and
// the Library opens this same dialog. The creator's own footage is never here.
//
// NOT a rail sector. The rail is five things you DO; this is where what they
// produced ends up. It shares a door with past chats because both are things
// Golaam has kept rather than things it can do.
//
// The popover is 216px, which is enough to FIND something and not enough to
// look at it — so a tile opens a full dialog. That split is the one real cost
// of keeping the gallery here, and paying it deliberately is better than
// pretending a picture fits in a dropdown.
//
// The files themselves come from /api/image, /api/video and /api/audio, the
// same endpoints the transcript uses, which already refuse a path outside the
// allowed roots. Nothing new is exposed.
// ─────────────────────────────────────────────────────────────────────────────

import { bytesFmt, chatAgeLabel, escapeHtml } from '../chat-format.mjs';

const ENDPOINT = { picture: '/api/image', video: '/api/video', audio: '/api/audio' };
const KIND_ICON = { picture: '\u{1F5BC}', video: '\u{1F3AC}', audio: '\u{1F50A}' };

/**
 * The prompt, recovered from the filename.
 *
 * MakePicture names a file `<date>-<time>-<the prompt, trimmed>.jpg`. For
 * anything made before sidecars existed this is the ONLY description it
 * carries, which is why it is worth unpicking rather than showing the raw name.
 */
export function mediaCaption(name) {
  if (typeof name !== 'string' || !name) return '';
  const withoutExt = name.replace(/\.[^.]+$/, '');
  const withoutStamp = withoutExt.replace(/^\d{8}-\d{6}-/, '');
  const words = withoutStamp.replace(/[-_]+/g, ' ').trim();
  // Fall back through what is left, ending at the raw name: `.gitkeep` is ALL
  // extension, so stripping it leaves nothing and the tile would be captioned
  // with an empty string.
  if (!words) return withoutExt || name;
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const SHAPE_WORDS = { tall: 'tall 9:16', portrait: 'portrait 4:5', square: 'square', wide: 'wide 16:9' };

/** 75 -> "1:15", 3725 -> "1:02:05". */
export function clockOf(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** A tile's words and the dialog's title: a clip by its title, a finished video by its project. */
export function madeTitle(item) {
  const story = item?.story;
  if (story?.how === 'render') return [item.project?.name, story.title].filter(Boolean).join(' · ') || mediaCaption(item.name);
  return story?.title || mediaCaption(item?.made?.prompt || item?.name);
}

/** What something Golaam made by editing is, in words (no prompt: it has none). */
export function storyLine(item) {
  const story = item?.story;
  if (!story) return '';
  // A picture Golaam made in a Studio project (film R): what it is shows in its frame; say only when it is finished.
  if (story.how === 'picture') return story.final ? "Finished: it passed Studio's check, ready to post." : '';
  if (story.how === 'render') return 'A finished video, made by /studio-video or /studio-short.';
  const of = story.from ? ` of ${story.from}` : '';
  const head = story.how === 'clip' ? `A clip${of}, cut by its words` : `An edit${of}, cut by its words`;
  const tail = [
    story.shape ? SHAPE_WORDS[story.shape] ?? story.shape : '',
    story.captions === 'burned' ? 'captions burned in' : story.captions === 'file' ? 'captions in a file beside it' : '',
    story.sound === 'cleaned' ? 'the sound cleaned' : '',
  ].filter(Boolean).join(', ');
  return `${head}${tail ? `: ${tail}` : ''}.${story.why ? ` Golaam picked it: ${story.why}.` : ''}`;
}

/** What a tile is, for Studio's Library: "Clip · tall 9:16 · 0:34", "Picture · 1024×1024". */
export function kindLabel(item) {
  const story = item?.story;
  const length = story?.seconds ? clockOf(story.seconds) : item?.made?.seconds ? clockOf(item.made.seconds) : '';
  if (story && story.how !== 'picture') {
    const what = story.how === 'clip' ? 'Clip' : story.how === 'edit' ? 'Edit' : 'Video';
    return [what, story.shape ? SHAPE_WORDS[story.shape] ?? story.shape : '', length].filter(Boolean).join(' · ');
  }
  if (item?.kind === 'picture') return ['Picture', item.width && item.height ? `${item.width}×${item.height}` : ''].filter(Boolean).join(' · ');
  return [item?.kind === 'audio' ? 'Voice' : 'Video', length].filter(Boolean).join(' · ');
}

/** The rows of the detail dialog, in order, skipping what is not known. */
export function detailRows(item) {
  const made = item.made ?? null;
  const story = item.story ?? null;
  const rows = [];

  // "Made by" is the reason the sidecar exists. Anything produced before it
  // did will never have one, and says so rather than inventing an engine.
  // An edit, a clip or a finished video has no sidecar: Golaam made it on this
  // computer, and its story says from what.
  if (story?.how === 'picture' && !made?.engine?.label) {
    // Composed, cut out or sized by Studio's own tools on this computer; a picture an engine drew says which, below.
    rows.push(['Made by', 'Golaam, in Studio', 'on this computer · free']);
  } else if (story && story.how !== 'picture') {
    if (story.how === 'render') rows.push(['Made by', "Golaam's video maker", 'on this computer']);
    else rows.push(['Made by', story.from ? `Golaam, from the words of ${story.from}` : "Golaam, from a recording's words", 'on this computer · free']);
  } else if (made?.engine?.label) {
    const free = made.engine.free === true ? 'free' : made.cost || null;
    rows.push(['Made by', made.engine.label, [free, made.model?.label].filter(Boolean).join(' · ')]);
  } else {
    rows.push(['Made by', 'not recorded', 'made before Golaam kept track']);
  }

  // The sidecar's own timestamp wins over the file's. mtime is when these
  // BYTES were last written, which a copy, a move or a backup restore all
  // change — measured: copies of five pictures into a test folder every one of
  // them dated today. madeAt is when it was actually made, and survives that.
  // The project it belongs to. Its words are filled in by the dialog, as a
  // button that opens it in Studio (createGallery); reserved here for order.
  if (item.project?.name) rows.push(['Project', item.project.name, null]);

  const when = made?.madeAt ? new Date(made.madeAt) : new Date(item.mtime);
  rows.push(['When', Number.isNaN(when.getTime()) ? new Date(item.mtime).toLocaleString() : when.toLocaleString(), null]);

  const size = [
    bytesFmt(item.size),
    item.width && item.height ? `${item.width}×${item.height}` : null,
    (item.name.match(/\.([^.]+)$/)?.[1] ?? '').toUpperCase() || null,
  ].filter(Boolean);
  rows.push(['File', size.join(' · '), null]);

  if (made?.voice) rows.push(['Voice', made.voice, null]);
  if (made?.seconds) rows.push(['Length', `${made.seconds}s`, null]);
  else if (story?.seconds) rows.push(['Length', clockOf(story.seconds), null]);

  // FROM, then WHERE — the order the design settled on. The row is RESERVED
  // here rather than appended by openDetail, so the order of this list is
  // decided in ONE place; appending it afterwards is what put it below Where.
  // Its text is filled in later, once the chat's title has been looked up.
  if (made?.sessionId) rows.push(['From', '', null]);

  // WHERE: the folder, not the full path. The filename is already this
  // dialog's title, and the whole path is what Copy path is for.
  //
  // Split on both separators rather than matching a regex over a Windows path,
  // where every backslash has to be escaped twice over and one missed pair
  // turns the expression into something that silently matches nothing.
  //
  // Guarded, because every field here comes off the wire: a missing one drops
  // its row rather than throwing and leaving the whole dialog blank.
  if (typeof item.path === 'string' && item.path) {
    const folder = item.path.split(/[\\/]+/).filter(Boolean).slice(0, -1);
    // Shortened to ~ from the config directory on, so the row is about which
    // of Golaam's folders this lives in rather than who is logged in.
    // '.golaam-next' (this Golaam's home) or '.golaam': matching '.golaam'
    // alone never found '.golaam-next', and the row showed the user's name.
    const fromConfig = folder.findIndex(part => part === '.golaam-next' || part === '.golaam');
    const shown = fromConfig === -1 ? folder : ['~', ...folder.slice(fromConfig)];
    if (shown.length) rows.push(['Where', shown.join('/'), null]);
  }
  return rows;
}

export function createGallery({
  $grid, $overlay, $title, $stage, $prompt, $dl, $copy, $delete, $close, $back, $reveal,
  token: TOKEN, addError, onOpenChat, onBack, onOpenProject, onOpenLibrary, onDeleted, onOpenEditRoom,
}) {
  let items = [];
  let loaded = false;
  let open = null;                      // the item the dialog is showing
  let openedFrom = 'made';              // 'made' (the popover) or 'library' (Studio)
  const $promptLabel = $prompt?.previousElementSibling ?? null;
  // A finished video is removed in Settings › Storage, not here: said in place of Delete.
  const $storageNote = document.createElement('span');
  $storageNote.className = 'made-sub made-storage-note';
  $storageNote.textContent = 'Remove it in Settings › Storage';
  $storageNote.hidden = true;
  $delete?.after($storageNote);
  // An edit or a clip of a project's recording opens in Studio's Edit room (slice 4d).
  const $editRoom = document.createElement('button');
  $editRoom.type = 'button';
  $editRoom.className = 'btn ghost made-edit-room';
  $editRoom.textContent = 'Open in the Edit room';
  $editRoom.hidden = true;
  $copy?.before($editRoom);
  $editRoom.addEventListener('click', () => {
    const item = open;
    if (!item?.project?.id) return;
    closeDetail();
    onOpenEditRoom?.({ projectId: item.project.id, itemPath: item.path });
  });
  /**
   * sessionId -> that chat's title, fetched once.
   *
   * The sidecar records WHICH chat asked, not what it was called — a title
   * does not exist yet at the moment a picture is saved. So the name is looked
   * up when the dialog opens, from the same list the Chats tab uses.
   */
  let chatTitles = null;

  async function chatTitleFor(sessionId) {
    if (!chatTitles) {
      chatTitles = new Map();
      try {
        const res = await fetch('/api/sessions?limit=200');
        for (const row of (await res.json()).sessions ?? []) chatTitles.set(row.id, row.title);
      } catch {
        // No titles available; the link still works, it just reads generically.
      }
    }
    return chatTitles.get(sessionId) || '';
  }


  const srcFor = item =>
    `${ENDPOINT[item.kind]}?path=${encodeURIComponent(item.path)}` +
    `&token=${encodeURIComponent(TOKEN)}`;

  // ---------- the grid, inside the popover ----------

  function matching(needle) {
    const q = needle.trim().toLowerCase();
    if (!q) return items;
    return items.filter(i =>
      `${i.name} ${i.made?.prompt ?? ''} ${i.made?.engine?.label ?? ''} ${i.story?.title ?? ''} ${i.project?.name ?? ''}`.toLowerCase().includes(q));
  }

  function renderMade(needle = '') {
    if (!loaded) {
      $grid.innerHTML = '<div class="history-empty">Reading what Golaam made…</div>';
      return;
    }
    const shown = matching(needle);
    if (!shown.length) {
      $grid.innerHTML = items.length
        ? '<div class="history-empty">Nothing matches.</div>'
        : '<div class="history-empty">Nothing yet. Ask for a picture, a video or ' +
          'something read aloud, and it will appear here.</div>';
      return;
    }
    // Only pictures get a thumbnail. A <video> per tile would have the browser
    // opening a decoder for each one inside a dropdown.
    $grid.innerHTML = shown
      .map((item, i) => {
        const caption = escapeHtml(madeTitle(item));
        const thumb =
          item.kind === 'picture'
            ? `<img class="made-thumb" src="${srcFor(item)}" alt="" loading="lazy">`
            : `<span class="made-glyph">${KIND_ICON[item.kind] ?? ''}</span>`;
        return (
          `<button type="button" class="made-tile" data-index="${i}" title="${caption}">` +
          `${thumb}<span class="made-tile-cap">${caption}</span></button>`
        );
      })
      .join('') +
      // One list with Studio's Library: the way there, under the grid.
      (onOpenLibrary ? '<button type="button" class="link-btn made-library-link">All of it in Studio’s Library →</button>' : '');
    $grid.dataset.filter = needle;
  }

  async function loadMade(needle = '') {
    try {
      const res = await fetch('/api/gallery?limit=200');
      const data = await res.json();
      items = Array.isArray(data.items) ? data.items : [];
      loaded = true;
      renderMade(needle);
    } catch (error) {
      loaded = true;
      items = [];
      $grid.innerHTML = '<div class="history-empty">Could not read what Golaam made.</div>';
      addError?.(error instanceof Error ? error.message : String(error));
    }
  }

  $grid.addEventListener('click', event => {
    if (event.target.closest?.('.made-library-link')) { onOpenLibrary?.(); return; }
    const tile = event.target.closest?.('.made-tile');
    if (!tile) return;
    const item = matching($grid.dataset.filter ?? '')[Number(tile.dataset.index)];
    if (item) openDetail(item);
  });

  // ---------- the detail dialog ----------

  function openDetail(item, { from = 'made' } = {}) {
    open = item;
    openedFrom = from;
    $title.textContent = madeTitle(item);

    // The element that can actually play it. An <img> pointed at an MP4 shows
    // a broken icon, which reads as a corrupted file rather than a video.
    const src = srcFor(item);
    $stage.innerHTML =
      item.kind === 'picture'
        ? `<img class="made-full" src="${escapeHtml(src)}" alt="">`
        : item.kind === 'video'
          ? `<video class="made-full" src="${escapeHtml(src)}" controls autoplay></video>`
          : `<audio class="made-audio" src="${escapeHtml(src)}" controls autoplay></audio>`;

    if ($promptLabel) $promptLabel.textContent = item.story ? 'What it is' : 'Prompt';
    $prompt.textContent = item.story ? storyLine(item) : item.made?.prompt || mediaCaption(item.name);
    $dl.innerHTML = detailRows(item)
      .map(([key, value, sub]) =>
        `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(value)}` +
        (sub ? `<br><span class="made-sub">${escapeHtml(sub)}</span>` : '') +
        `</dd>`)
      .join('');

    // The chat that asked for it — only when the sidecar recorded one, and only
    // when there is somewhere to send it.
    if (item.made?.sessionId && onOpenChat) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'made-from';
      button.textContent = 'the chat that made this →';
      // Named once the list arrives. Async because the dialog must open now,
      // not after a round trip — the title fills in a moment later.
      void chatTitleFor(item.made.sessionId).then(title => {
        if (title) button.textContent = `the chat "${title}" →`;
      });
      button.addEventListener('click', () => {
        closeDetail();
        onOpenChat(item.made.sessionId);
      });
      const dt = [...$dl.querySelectorAll('dt')].find(d => d.textContent === 'From');
      const dd = dt?.nextElementSibling;
      if (dd) {
        dd.textContent = '';
        dd.appendChild(button);
      }
    }

    // Its project, as a way into Studio (one road: the dialog leads there).
    if (item.project?.id && onOpenProject) {
      const dt = [...$dl.querySelectorAll('dt')].find(d => d.textContent === 'Project');
      const dd = dt?.nextElementSibling;
      if (dd) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'made-from';
        button.textContent = `${item.project.name} · open in Studio →`;
        button.addEventListener('click', () => { closeDetail(); onOpenProject(item.project); });
        dd.textContent = '';
        dd.appendChild(button);
      }
    }

    const isRender = item.story?.how === 'render';
    $editRoom.hidden = !(onOpenEditRoom && item.project?.id && (item.story?.how === 'edit' || item.story?.how === 'clip'));
    // A picture in a Studio project stays: a photo the creator copied in looks just the same (Show in folder).
    $delete.hidden = isRender || item.story?.how === 'picture';
    $storageNote.hidden = !isRender;
    $delete.textContent = 'Delete';
    $delete.classList.remove('is-armed');
    $delete.disabled = false;
    $overlay.hidden = false;
  }

  function closeDetail() {
    $overlay.hidden = true;
    // Stop playback: a hidden <video> keeps going, and the sound of a clip you
    // thought you closed is a genuinely alarming bug.
    $stage.innerHTML = '';
    open = null;
  }

  $close?.addEventListener('click', closeDetail);
  // Back, not close. The dialog is opened FROM the popover, and the popover
  // shuts itself when it opens — so closing alone leaves you on the chat with
  // no way back to the grid except starting again.
  $back?.addEventListener('click', event => {
    // stopPropagation, or the popover closes the instant it reopens: the
    // history panel shuts itself on any click outside its own element, and
    // this button is outside it. Measured — Back closed the dialog and left
    // nothing behind.
    event.stopPropagation();
    const from = openedFrom;
    closeDetail();
    if (from === 'made') onBack?.();
  });

  $overlay?.addEventListener('click', event => {
    if (event.target === $overlay) closeDetail();   // the veil, not the dialog
  });
  document.addEventListener('keydown', event => {
    // The key is used: the chat's Esc then stops no answer (break-it H1).
    if (event.key === 'Escape' && !$overlay.hidden) { event.preventDefault(); closeDetail(); }
  });

  $copy?.addEventListener('click', async () => {
    if (!open) return;
    try {
      await navigator.clipboard.writeText(open.path);
      $copy.textContent = 'Copied';
      setTimeout(() => { $copy.textContent = 'Copy path'; }, 1400);
    } catch {
      // A page served over http:// on some browsers has no clipboard. Select
      // the path instead of failing silently.
      $prompt.textContent = open.path;
    }
  });

  // Only the local server can do this — the browser cannot open Explorer, but
  // the process serving the page is on the same machine.
  $reveal?.addEventListener('click', async () => {
    if (!open) return;
    try {
      const res = await fetch(`/api/gallery/reveal?path=${encodeURIComponent(open.path)}`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!data.revealed) throw new Error(data.note || 'the server refused');
    } catch (error) {
      addError?.(`Could not open the folder: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  // Two clicks, as everywhere else that destroys something.
  $delete?.addEventListener('click', async () => {
    if (!open) return;
    if (!$delete.classList.contains('is-armed')) {
      $delete.classList.add('is-armed');
      $delete.textContent = 'Delete for good?';
      return;
    }
    const doomed = open;
    $delete.disabled = true;
    try {
      const res = await fetch(`/api/gallery?path=${encodeURIComponent(doomed.path)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!data.deleted) throw new Error(data.note || 'the server refused');
      items = items.filter(i => i.path !== doomed.path);
      closeDetail();
      renderMade($grid.dataset.filter ?? '');
      onDeleted?.(doomed);
    } catch (error) {
      $delete.disabled = false;
      $delete.classList.remove('is-armed');
      $delete.textContent = 'Delete';
      addError?.(`Could not delete that file: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  // $grid comes back too: the popover hides and shows it when tabs change,
  // and it is the one element this module does not own the visibility of.
  return { loadMade, renderMade, closeDetail, openDetail, isLoaded: () => loaded, $grid };
}
