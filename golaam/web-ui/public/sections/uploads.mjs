// ─────────────────────────────────────────────────────────────────────────────
// Files on their way into a chat (break-it M12; the user's choices, 2026-11-05)
// ─────────────────────────────────────────────────────────────────────────────
// A 400 MB attachment showed nothing for two minutes, and a message sent
// meanwhile went without it. Now: a file over 1 GB is refused before it is
// sent (the server refuses it too: routes/chat.mjs); each file on its way shows
// in the tray as "Uploading 37%", and × stops it; Send while one is on its way
// waits for it ("Sends when big.zip has uploaded"), and if one fails or is
// removed meanwhile, nothing is sent and the message stays in the box.
// The transfer itself (an XMLHttpRequest: fetch cannot tell how much went) is
// the page's: `transfer(file, sessionId, onProgress)` -> { done, abort }.
// ─────────────────────────────────────────────────────────────────────────────

/** The most one attached file may be: 1 GB (the user's pick). */
export const ATTACH_MAX_BYTES = 1024 ** 3;

export const tooBigWords = name => `"${name}" is over 1 GB, too big to attach. Tell Golaam where it is on your computer, and it reads it there.`;

/** The tray's line for a file on its way, in place of its size. */
export function uploadingWords(loaded, total) {
  const pct = total > 0 ? Math.min(100, Math.max(0, Math.floor((loaded / total) * 100))) : 0;
  return `Uploading ${pct}%`;
}

/** Said when Send waits for files on their way. */
export function waitingWords(names) {
  const list = [...names];
  const joined = list.length <= 1 ? (list[0] ?? 'the file') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
  return `Sends when ${joined} ${list.length > 1 ? 'have' : 'has'} uploaded`;
}

export function createUploads({ transfer, onChange = () => {}, onArrived = () => {}, onFailed = () => {} }) {
  const going = new Map(); // id -> { id, name, size, loaded, abort }
  let waiters = [];
  let lost = 0; // files that failed or were removed: a wait that saw one sends nothing
  let next = 0;

  const settle = () => {
    if (going.size) return;
    const now = waiters;
    waiters = [];
    for (const w of now) w(lost === w.lostAtStart);
  };

  return {
    /** Start sending one file; `{ error }` (words) when it is too big. */
    add(file, sessionId) {
      if (file.size > ATTACH_MAX_BYTES) return { error: tooBigWords(file.name) };
      const id = `u${++next}`;
      const item = { id, name: file.name, size: file.size, loaded: 0, abort: () => {} };
      going.set(id, item);
      const { done, abort } = transfer(file, sessionId, (loaded, total) => {
        item.loaded = loaded;
        if (total) item.size = total;
        onChange();
      });
      item.abort = abort;
      done.then(
        data => {
          if (!going.delete(id)) return;
          onArrived(Array.isArray(data?.files) ? data.files : []);
          onChange();
          settle();
        },
        err => {
          if (!going.delete(id)) return;
          lost += 1;
          if (!err?.aborted) onFailed(file.name, err?.message ?? 'it did not arrive');
          onChange();
          settle();
        },
      );
      onChange();
      return { id };
    },
    /** × on a file on its way: it stops, and a waiting Send sends nothing. */
    remove(id) {
      const item = going.get(id);
      if (!item) return;
      going.delete(id);
      lost += 1;
      item.abort();
      onChange();
      settle();
    },
    /** Another chat: whatever was on its way stops. */
    clear() {
      for (const id of [...going.keys()]) this.remove(id);
    },
    uploading: () => [...going.values()].map(({ id, name, size, loaded }) => ({ id, name, size, loaded })),
    busy: () => going.size > 0,
    /** Resolves when nothing is on its way: true if all of it arrived, false if one failed or was removed. */
    wait() {
      return new Promise(resolve => {
        const w = ok => resolve(ok);
        w.lostAtStart = lost;
        waiters.push(w);
        settle();
      });
    },
  };
}
