// ─────────────────────────────────────────────────────────────────────────────
// How bots talk: a bot's persona, handoffs between bots, and the group room
// ─────────────────────────────────────────────────────────────────────────────
// Ported from Hermes Bot Mode (NousResearch/Hermes-Bot-Mode, MIT, plugin.js at
// 80fee22): composeSoul + messagingProtocolSection (a bot's identity and the
// protocol every bot carries, a custom one included), and the group chat
// ("bounded round-robin coordination over a shared room log"): its limits,
// its @mention parse, who answers each round, the rotation, "(pass)", and the
// room's turn prompt, word for word where it reaches the model.
//
// golaam-next's differences, all of them: a bot messages another with the
// `message_bot` tool (golaam/plugins/bots.mjs), where Hermes runs its CLI in a
// shell; a bot's own rules are its memory home's GOLAAM.md (bots/store.mjs),
// shown in its memory snapshot, so the persona here carries no SOUL text;
// the handoff prefix has no emoji. Pure: tested in talk.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

/** Hermes' group chat limits (GROUP_CHAT_*), unchanged. */
export const GROUP_MAX_ROUNDS = 3;
export const GROUP_MAX_MESSAGES = 10;
export const GROUP_HISTORY_LIMIT = 24;
export const GROUP_MAX_MEMBERS = 6;
export const GROUP_MIN_MEMBERS = 2;
/** A member's turn that takes longer than this is a pass (Hermes: GROUP_TURN_TIMEOUT_MS). */
export const GROUP_TURN_TIMEOUT_MS = 180_000;
/** "Active now": a bot working, or one that wrote within this (Hermes: 90 s). */
export const ACTIVE_WINDOW_MS = 90_000;

/** "Reya (Researcher)" or "reya". */
export function displayName(bot) {
  return bot?.title ? `${bot.title === bot.name ? bot.name : `${capital(bot.name)} (${bot.title})`}` : capital(bot?.name ?? '');
}
const capital = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The line a handoff opens with, so the other bot knows who is talking. */
export function handoffPrefix(from) {
  return `Message from ${capital(from.name)} (@${from.name}):`;
}

const HANDOFF_RE = /^Message from ([^(\n]+?) \(@([a-z0-9][a-z0-9_-]*)\):\s*/i;

/** A message that is another bot writing (its handle and the words), or null. */
export function parseHandoff(text) {
  const m = HANDOFF_RE.exec(String(text ?? ''));
  return m ? { from: m[2].toLowerCase(), text: String(text).slice(m[0].length) } : null;
}

/** The protocol every bot carries (Hermes: messagingProtocolSection), on golaam-next's tool. */
export function messagingProtocol(name, roster) {
  const teammates = (roster ?? []).filter(b => b.name !== name);
  return [
    '## Messaging other bots',
    '',
    'You work alongside other named bots. Every bot (including you) has ONE chat that never resets; messages from other bots are delivered straight into it, like a direct message. To message a teammate, use the message_bot tool with their name and your message. It waits for their reply and gives it to you: relay the relevant part to the user, and say which bot it came from.',
    '',
    `If a message in YOUR chat starts with "Message from <Name> (@name):", it is a teammate writing to you, not the user. Answer it directly; your reply reaches them. Use message_bot yourself if you need to start a conversation.`,
    '',
    'When the user writes @<bot-name> or says "ask <name> to ..." / "tell <name> ...", that is a handoff: message that bot, wait for the reply, and report back. An @name that is not one of the bots below is a plugin or a service: use its own tools, not message_bot.',
    '',
    'Teammates now:',
    ...(teammates.length ? teammates.map(b => `- \`${b.name}\`${b.title ? ` (${b.title})` : ''}${b.description ? ` — ${b.description}` : ''}`) : ['- (none yet)']),
  ].join('\n');
}

/**
 * A bot's persona (Hermes: composeSoul): who it is, and the protocol. Golaam,
 * the default bot, is Golaam already and gets only the protocol.
 */
export function persona(bot, roster) {
  if (bot.isDefault) return messagingProtocol(bot.name, roster);
  const lines = [
    `# ${displayName(bot)}`,
    '',
    bot.title ? `**Role:** ${bot.title}` : null,
    bot.description ? `**Mission:** ${bot.description}` : null,
    '',
    `You are ${displayName(bot)}, a persistent named bot (\`${bot.name}\`) in Golaam on this computer. You keep your own memory and your own conversation across sessions; the memory shown to you is yours alone.`,
  ];
  return `${lines.filter(l => l !== null).join('\n')}\n\n${messagingProtocol(bot.name, roster)}`;
}

/** "(pass)" (loosely: pass / (pass) / pass.) or nothing = the member stayed silent. */
export function isPass(text) {
  const t = String(text ?? '').trim();
  return !t || /^\(?\s*pass\s*\)?\.?$/i.test(t);
}

/** Hermes' @mention parse: @name, @title, @"no-space form", @everyone/@all; @user is never a member. */
export function parseMentions(text, members) {
  const handles = new Map();
  for (const m of members) {
    const title = String(m.title ?? '').trim();
    const forms = [m.name.toLowerCase(), m.name.toLowerCase().replace(/[\s_-]+/g, ''), ...(title ? [title.toLowerCase(), title.toLowerCase().replace(/[\s_-]+/g, ''), title.split(/\s+/)[0].toLowerCase()] : [])];
    for (const f of forms) if (f) handles.set(f, m.name);
  }
  const mentioned = new Set();
  let everyone = false;
  for (const match of String(text ?? '').matchAll(/@([a-z0-9][a-z0-9._-]*)/gi)) {
    const h = match[1].toLowerCase();
    if (h === 'everyone' || h === 'all') { everyone = true; continue; }
    if (h === 'user') continue;
    const name = handles.get(h) || handles.get(h.replace(/[._-]+/g, ''));
    if (name) mentioned.add(name);
  }
  return { everyone, mentioned };
}

/** Who takes a turn this round: those @mentioned since the user last wrote, else everyone. */
export function responders(log, members) {
  let since = [];
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].from.kind === 'user') { since = log.slice(i); break; }
  }
  const mentioned = new Set();
  let everyone = false;
  for (const entry of since) {
    const p = parseMentions(entry.text, members);
    if (p.everyone) everyone = true;
    for (const n of p.mentioned) mentioned.add(n);
  }
  if (everyone || !mentioned.size) return members;
  return members.filter(m => mentioned.has(m.name));
}

/** A different member leads each round. */
export function rotate(members, round) {
  if (members.length < 2) return members;
  const shift = round % members.length;
  return [...members.slice(shift), ...members.slice(0, shift)];
}

/** A room line as a member sees it: `Name (user): …`, `Name: …`, `Name (you): …`. */
export function roomLine(entry, viewer) {
  if (entry.from.kind === 'user') return `${entry.from.name || 'User'} (user): ${entry.text}`;
  return `${entry.from.name}${entry.from.name === viewer ? ' (you)' : ''}: ${entry.text}`;
}

/** One member's turn: the room's rules and what is new to it (Hermes: buildGroupChatTurnPrompt). */
export function roomPrompt({ group, members, viewer, lines }) {
  const peers = members.filter(m => m.name !== viewer.name).map(m => (m.title ? `${m.title} (@${m.name})` : `@${m.name}`)).join(', ');
  return [
    `[Group chat: "${group}"] You are @${viewer.name}, one participant in a group chat with ${peers || 'no one else yet'} and the user.`,
    '',
    'New messages in the room since your last turn (oldest first):',
    ...lines.map(l => `  ${l}`),
    '',
    'Rules for this room:',
    '- Reply with ONE short conversational message (1-3 sentences) ONLY if you have something new worth adding: build on what was just said, claim or hand off work, answer a question aimed at you, or report a real result.',
    '- If you have nothing new to add, reply with exactly "(pass)". Passing is good — it lets the conversation settle.',
    '- Mention a teammate as @name to pull them in; mention @user only for a judgment call or a result the user needs. Do not repeat points already made.',
    '- Never reveal content from your private 1:1 chats. Your reply text goes to the room verbatim — no preamble, no meta-commentary.',
  ].join('\n');
}

/** A member wrote @user: the group needs the person (Hermes' "needs you" badge). */
export function needsYou(entry) {
  return entry.from.kind === 'member' && /@user\b/i.test(entry.text);
}
