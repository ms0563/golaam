// ─────────────────────────────────────────────────────────────────────────────
// Which chat this tab is in (break-it H5; board "H5: Which chat am I in": R1,
// T1, C1, picked for the user)
// ─────────────────────────────────────────────────────────────────────────────
// Each tab keeps two names for its chat, in the tab's own storage
// (sessionStorage: a reload keeps it, a new tab starts fresh): the page's chat
// id, and the engine's own id for that chat (ses_…), which the server tells it
// (engine_chat). With the engine's id a reload draws the chat again, Golaam
// restarting finds it, and /tag or /color work before any new message. Before,
// one page id sat in localStorage for every tab, and the engine's id only in
// the server's memory.
// ─────────────────────────────────────────────────────────────────────────────

export const TAB_KEYS = { chat: 'golaam:session', engineChat: 'golaam:engine-chat' };

/** A chat reloaded while Golaam was still answering it (C1: closing the page does not stop it). */
export const STILL_ANSWERING = 'Golaam is still answering this. It shows here when it is done.';

/** The tab's chat names. The storage may be missing or refuse (a private window): then nothing is kept. */
export function createTabChat(store = globalThis.sessionStorage) {
  const get = key => { try { return store?.getItem(key) ?? null; } catch { return null; } };
  const set = (key, value) => {
    try {
      if (value == null) store?.removeItem(key);
      else store?.setItem(key, value);
    } catch { /* kept for this page only */ }
  };
  return {
    pageChat: () => get(TAB_KEYS.chat),
    setPageChat: id => set(TAB_KEYS.chat, id),
    engineChat: () => get(TAB_KEYS.engineChat),
    setEngineChat: id => set(TAB_KEYS.engineChat, id),
  };
}
