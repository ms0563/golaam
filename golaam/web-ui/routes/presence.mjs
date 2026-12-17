// ─────────────────────────────────────────────────────────────────────────────
// Which windows are open, and stopping when the last one closes
// ─────────────────────────────────────────────────────────────────────────────
// Settings › Background promises "While Golaam is open": schedules and watches
// run while the terminal or the page is open. Since the terminal came
// (883ce36b25), golaam-next and golaam-next web start Golaam hidden, and it
// never stopped, so it counted as open for ever. Now each window holds one
// connection here while it is open (the page: an EventSource; the terminal:
// a streaming request from its plugin); when the last one closes, a hidden
// Golaam stops after GRACE_MS (a page reload closes and opens again in a
// moment). Started and no window ever comes: it stops after STARTUP_MS.
// golaam-next serve, run by hand in its own window, never stops by itself.
// With "With the computer" the runner keeps your schedules going on its own
// (runner.mjs; tasks start their own engine, worker-engine.mjs).
//   GET /api/presence?screen=page|terminal[&window=<id>]   held open while the window is
// A terminal window names itself (its id, made when it opens): when it closes,
// `onClose` hears which, and the chat it started off the record is erased
// (routes/off-record.mjs leaveWindow).
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────

export const GRACE_MS = 10_000;
export const STARTUP_MS = 180_000;
const KEEP_ALIVE_MS = 25_000;

const SAFE_WINDOW = /^[A-Za-z0-9_-]{1,64}$/;

export function createPresence({ stopWhenClosed, onEmpty, onClose = () => {}, graceMs = GRACE_MS, startupMs = STARTUP_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const open = { page: 0, terminal: 0 };
  let timer = null;
  const total = () => open.page + open.terminal;
  const wait = ms => {
    if (!stopWhenClosed) return;
    if (timer) clearTimer(timer);
    timer = setTimer(() => {
      timer = null;
      if (total() === 0) onEmpty();
    }, ms);
    timer?.unref?.();
  };

  return {
    /** A hidden Golaam waits for its first window, then for the last one to close. */
    start() { wait(startupMs); },
    open: () => ({ ...open }),
    handle(req, res, url) {
      if (url.pathname !== '/api/presence' || req.method !== 'GET') return false;
      const screen = url.searchParams.get('screen') === 'terminal' ? 'terminal' : 'page';
      const named = url.searchParams.get('window') ?? '';
      const window = SAFE_WINDOW.test(named) ? named : null;
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': open\n\n');
      open[screen]++;
      if (timer) { clearTimer(timer); timer = null; }
      const alive = setInterval(() => { try { res.write(': still\n\n'); } catch { /* closing */ } }, KEEP_ALIVE_MS);
      alive.unref?.();
      let gone = false;
      req.on('close', () => {
        if (gone) return;
        gone = true;
        clearInterval(alive);
        open[screen]--;
        try { onClose({ screen, window }); } catch { /* a listener's trouble never keeps a window counted */ }
        if (total() === 0) wait(graceMs);
      });
      return true;
    },
  };
}
