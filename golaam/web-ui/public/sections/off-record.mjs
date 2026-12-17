// ─────────────────────────────────────────────────────────────────────────────
// Off the record: a chat Golaam keeps nothing of (the Next page)
// ─────────────────────────────────────────────────────────────────────────────
// Board "One Golaam" step 3 (https://claude.ai/artifact/AuzRSkDArBhf9crE9m7ikB;
// the user's name for it: "Off the record"). On a fresh chat, a chip beside
// "Working in" above the box, off or on, with its line once it is on. Turned on
// before the first message only; once a chat has begun it stays what it is.
// In such a chat: its line at the start, the chip (no longer a switch), the
// box's words. Leaving it (New chat, a past chat, a bot) erases it on the
// server (routes/off-record.mjs, through /api/new-session); a reload keeps it
// (T3a) and draws it again (GET /api/off-record).
//
// Kept per chat id in this browser, as "Working in" is (sections/workspace.mjs):
// 'on' (asked for, nothing sent yet), 'started' (off the record) or 'begun'
// (began on the record: no switch). Only the chat's id is kept here, never a
// word of it. What the code holds (no memory, nothing lasting, erased) is the
// server's: the page shows what the engine says the chat is, not what it asked.
// ─────────────────────────────────────────────────────────────────────────────

export const OFF_RECORD_WORDS = {
  chip: 'Off the record',
  chipOn: 'Off the record · on',
  line: 'Golaam keeps nothing of this chat: no memory read or saved, deleted when you leave it.',
  start: 'Off the record: Golaam does not read or save your memory here, sets up nothing that lasts, and deletes this chat, with every copy, when you leave it. Files it makes for you stay. The AI you send it to (Claude, ChatGPT…) has its own rules for what it keeps.',
  notOff: 'This chat had already begun, so it is not off the record. Start a new chat to go off the record.',
  placeholder: 'Message golaam… (off the record)',
  // A phone's box fits no more (chat.js SHORT_PLACEHOLDER, for the same reason).
  placeholderShort: 'Off the record…',
  titleOff: 'Start this chat off the record: Golaam keeps nothing of it',
  titleOn: 'Off the record. Click to turn it off before your first message',
  titleStarted: 'This chat is off the record until you leave it',
};

const HALF_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>';

/**
 * One chat id's state: 'off' (a fresh chat), 'on', 'started' or 'begun'.
 * `storage` is localStorage or a stand-in; when it throws (a private window)
 * the state lives in this page only.
 */
export function offRecordState(storage) {
  const key = chat => `golaam:off-record:${chat}`;
  const memory = new Map();
  return {
    read(chat) {
      try { return storage.getItem(key(chat)) || 'off'; } catch { return memory.get(chat) ?? 'off'; }
    },
    write(chat, value) {
      memory.set(chat, value);
      try {
        if (value === 'off') storage.removeItem(key(chat));
        else storage.setItem(key(chat), value);
      } catch { /* kept for this page only */ }
    },
  };
}

export function createOffRecord({ $chip, $line, getSessionId, syncPlaceholder, addNotice, storage = globalThis.localStorage }) {
  const state = offRecordState(storage);
  // A past chat or a bot's: no switch, whatever the id holds.
  let hidden = false;
  // Another section is open (Bots, Studio…): the box is shared, the switch is the chat's (board "The chat places").
  let away = false;
  const now = () => state.read(getSessionId());
  const set = value => state.write(getSessionId(), value);

  function render() {
    const value = now();
    $chip.hidden = hidden || away || value === 'begun';
    $chip.classList.toggle('is-on', value === 'on' || value === 'started');
    $chip.classList.toggle('is-locked', value === 'started');
    $chip.setAttribute('aria-pressed', String(value === 'on' || value === 'started'));
    $chip.title = value === 'started' ? OFF_RECORD_WORDS.titleStarted : value === 'on' ? OFF_RECORD_WORDS.titleOn : OFF_RECORD_WORDS.titleOff;
    $chip.innerHTML = `<span class="workspace-chip-icon">${HALF_ICON}</span><span class="workspace-label">${value === 'on' ? OFF_RECORD_WORDS.chipOn : OFF_RECORD_WORDS.chip}</span>`;
    $line.textContent = OFF_RECORD_WORDS.line;
    $line.hidden = hidden || away || value !== 'on';
    syncPlaceholder?.();
  }

  $chip.addEventListener('click', () => {
    const value = now();
    if (value !== 'off' && value !== 'on') return;
    set(value === 'on' ? 'off' : 'on');
    render();
  });

  render();

  return {
    /** What the next message asks for. */
    wanted: () => !hidden && (now() === 'on' || now() === 'started'),
    /** The box's words, when it is (or is about to be); `narrow`: a phone's. */
    placeholder: narrow => (!hidden && (now() === 'on' || now() === 'started') ? (narrow ? OFF_RECORD_WORDS.placeholderShort : OFF_RECORD_WORDS.placeholder) : null),
    /** Before the first message is shown: its line at the start of the chat. */
    opening() {
      if (!hidden && now() === 'on') addNotice(OFF_RECORD_WORDS.start);
    },
    /** The turn ended: the chat is what the engine says (`offRecord` from its `done`). */
    confirm(offRecord) {
      if (hidden) return;
      const value = now();
      if (offRecord) {
        if (value !== 'started') { set('started'); render(); }
        return;
      }
      if (value === 'on' || value === 'started') addNotice(OFF_RECORD_WORDS.notOff);
      if (value !== 'begun') { set('begun'); render(); }
    },
    /** Is this tab's chat off the record and begun (leaving it erases it)? */
    isStarted: () => !hidden && now() === 'started',
    /** The tab leaves its chat (its id is not coming back): nothing kept for it here. */
    left() {
      set('off');
    },
    /** A fresh chat (a new chat id): the switch again, off. */
    fresh() {
      hidden = false;
      render();
    },
    /** The section shown (rail.mjs): the switch only in Chat. */
    section(name) {
      away = name !== 'chat';
      render();
    },
    /** A past chat or a bot's: never off the record, no switch. */
    hide() {
      hidden = true;
      render();
    },
    /**
     * After a reload: a chat begun off the record is drawn again, if the server
     * still holds it; otherwise it was erased (Golaam closed meanwhile) and this
     * is a fresh chat. `clear` empties the conversation, `replay` draws its
     * entries. True when it was drawn.
     */
    async restore(replay, clear) {
      if (now() !== 'started') return false;
      let answer = null;
      try { answer = await fetch(`/api/off-record?chat=${encodeURIComponent(getSessionId())}`).then(r => r.json()); } catch { /* a fresh chat, below */ }
      if (answer?.on) {
        clear?.();
        addNotice(OFF_RECORD_WORDS.start);
        if (answer.entries?.length) replay(answer.entries);
        render();
        return true;
      }
      set('off');
      render();
      return false;
    },
  };
}
