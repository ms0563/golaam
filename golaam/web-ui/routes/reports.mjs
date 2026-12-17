// ─────────────────────────────────────────────────────────────────────────────
// A chat is told when the work it handed off ends (the design's "3 · B")
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's CLI took a task notification while idle and Golaam-Web
// kept what the chat said as a report. golaam-next's chats
// are OpenCode sessions, so this does it: every WATCH_MS it asks Activity
// (activity-cli.mjs `reports`) which tasks the open chats handed off have
// ended untold; for each, once its chat is idle, it runs one short turn in
// that chat, its message hidden from the transcript (OpenCode's synthetic
// part), and keeps what the chat said for the page (GET /api/chat/reports,
// which the Activity card polls: sections/activity.mjs).
//
// A user's message waits for a report turn in its chat (idle(chatId)), so
// two turns never run in one session at once.
//
// golaam-next's bots (routes/bots.mjs): a bot's one chat is told too when it
// is not open yet (`extraChats`: its saved session, continued), and a report
// in it is told as the bot (`extrasFor`: its persona, switches, owner, model);
// `onTold` lets its roster row show what it said. That is how a bot's routine
// lands in its chat (Hermes' Routines).
//
// The desk (board "One Golaam: the front desk", step 1; src/services/activity/
// desk.ts): what Activity noticed with no chat open is told in Golaam's one
// chat, when it is idle, in one hidden turn there, so Golaam's words know the
// whole conversation (Hermes' heartbeat inside the conversation, MIT). That
// turn runs in "Never ask": it can talk, and every step that would need a yes
// is refused by the engine, with no card (opencode-modes.mjs; not a real deny
// rule, which helpers would copy into later turns). Its facts (proof, what
// changed, Undo) are kept with it for the page.
// ─────────────────────────────────────────────────────────────────────────────

const WATCH_MS = 5_000;
/** After a desk turn the model could not answer, wait this long before trying again. */
export const DESK_RETRY_MS = 10 * 60_000;

/** What the chat reads when a task it handed off ends: what happened, and what to do. */
export function reportMessage(task) {
  const outcome = task.status === 'done'
    ? `finished. Its result:\n${task.result ?? '(no summary)'}`
    : task.status === 'stopped'
      ? 'was stopped before it finished.'
      : `did not finish: ${task.error ?? 'unknown error'}`;
  return `The background task "${task.title}" (${task.id}) ${outcome}\n\nTell the user, in a sentence or two, what it did and where the results are.`;
}

/**
 * `engine`: routes/opencode.mjs (openChats, runTurn). `runActivity`: the
 * activity helper. `busy(chatId)`: whether the user's own turn is running there.
 */
export function createReports({ engine, runActivity, busy = () => false, log = () => {}, intervalMs = WATCH_MS, extraChats = async () => [], extrasFor = async () => ({}), onTold = async () => {}, deskChat = null, now = () => Date.now() }) {
  const kept = new Map(); // chatId -> [{ text }]
  const running = new Map(); // chatId -> Promise of its report turn
  let timer = null;
  let looking = false;
  let deskWaitUntil = 0;

  async function look() {
    if (looking) return;
    looking = true;
    try {
      const opened = engine.openChats();
      const more = (await extraChats().catch(() => [])).filter(c => c.sessionID && !opened.some(o => o.chatId === c.chatId));
      const open = [...opened, ...more].filter(c => !busy(c.chatId) && !running.has(c.chatId));
      // Work handed off from an open chat (none open: none to tell); then the desk, which needs no chat open.
      const answer = open.length ? await runActivity(['reports'], { sessions: open.map(c => c.sessionID) }) : null;
      for (const task of answer?.finished ?? []) {
        const chat = open.find(c => c.sessionID === task.sessionId);
        if (!chat) continue;
        const turn = tell(chat, task).finally(() => running.delete(chat.chatId));
        running.set(chat.chatId, turn);
        await turn;
      }
      await lookDesk();
    } catch (err) {
      log(`[reports] ${err.message}`);
    } finally {
      looking = false;
    }
  }

  async function tell(chat, task) {
    const texts = new Map();
    const send = (name, data) => {
      if (name === 'assistant_delta') texts.set(data.index, (texts.get(data.index) ?? '') + data.text);
    };
    const extra = await extrasFor(chat).catch(() => ({}));
    const turn = await engine.runTurn({
      chatId: chat.chatId, cwd: chat.cwd, message: reportMessage(task), send, mode: chat.mode, synthetic: true,
      ...(chat.resume ? { resume: chat.sessionID } : {}), ...extra,
    });
    const text = (turn?.result ?? [...texts.values()].pop() ?? '').trim();
    await onTold(chat, { ...turn, result: text }).catch(() => {});
    if (!text) return;
    if (!kept.has(chat.chatId)) kept.set(chat.chatId, []);
    kept.get(chat.chatId).push({ text, taskId: task.id });
  }

  /** The desk: what Activity noticed, told in Golaam's one chat once it is idle. */
  async function lookDesk() {
    if (!deskChat || now() < deskWaitUntil) return;
    const chat = await deskChat().catch(() => null);
    if (!chat || busy(chat.chatId) || running.has(chat.chatId)) return;
    const pending = await runActivity(['desk'], { action: 'pending' });
    if (!pending?.ok || !pending.notices?.length || !pending.message) return;
    const turn = tellDesk(chat, pending).finally(() => running.delete(chat.chatId));
    running.set(chat.chatId, turn);
    await turn;
  }

  async function tellDesk(chat, pending) {
    const texts = new Map();
    const send = (name, data) => {
      if (name === 'assistant_delta') texts.set(data.index, (texts.get(data.index) ?? '') + data.text);
    };
    const extra = await extrasFor(chat).catch(() => ({}));
    const turn = await engine.runTurn({
      chatId: chat.chatId, cwd: chat.cwd, message: pending.message, send, synthetic: true,
      ...(chat.resume && chat.sessionID ? { resume: chat.sessionID } : {}), ...extra,
      // It can talk, never act: every step that would need a yes is refused, with no card.
      mode: 'dontAsk',
    }).catch(err => ({ isError: true, error: err.message }));
    const text = (turn?.result ?? [...texts.values()].pop() ?? '').trim();
    if (turn?.isError || !text || !turn?.userMessageID) {
      // Not told: the notices wait, and the desk tries again later, not every few seconds.
      deskWaitUntil = now() + DESK_RETRY_MS;
      log(`[desk] not told: ${turn?.error ?? 'no answer'}`);
      return;
    }
    const told = await runActivity(['desk'], { action: 'told', ids: pending.notices.map(n => n.id), prompt: turn.userMessageID });
    await onTold(chat, { ...turn, result: text }).catch(() => {});
    if (!kept.has(chat.chatId)) kept.set(chat.chatId, []);
    kept.get(chat.chatId).push({ text, desk: told?.facts ?? [] });
  }

  return {
    start() {
      if (!timer) {
        timer = setInterval(() => void look(), intervalMs);
        timer.unref?.();
      }
    },
    stop() {
      clearInterval(timer);
      timer = null;
    },
    /** What a chat said by itself since the page last asked; collected once. */
    take(chatId) {
      return kept.get(chatId)?.splice(0) ?? [];
    },
    /** Resolves once no report turn runs in this chat (a user's message waits for it). */
    idle(chatId) {
      return running.get(chatId) ?? Promise.resolve();
    },
    look,
  };
}
