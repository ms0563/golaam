// ─────────────────────────────────────────────────────────────────────────────
// Golaam's bots can message each other: the message_bot tool, for OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// Hermes Bot Mode's handoff (NousResearch/Hermes-Bot-Mode, MIT): a bot sends a
// message into another bot's one chat, waits for the reply, and reports back.
// Hermes does it by running its CLI in a shell; here the tool asks golaam-
// next's server (web-ui/routes/bots.mjs messageBot), which knows who is asking
// from this chat's session and runs the other bot's turn. Offered in every
// chat (an ordinary chat is Golaam's), never inside a background task, and
// only once the user has a bot of their own (the user, 2026-10-13: a tool
// nothing can use costs every message; the first bot made, or the last one
// removed, starts the engine again: routes/bots.mjs).
// Loaded with the server's address and key (routes/opencode.mjs golaamPlugins).
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { hasOwnBots } from '../bots/store.mjs';
import { getConfigHomeDir } from '../engines/home.ts';
import { canDelegate } from '../src/services/activity/tools.ts';

export const MESSAGE_BOT_DESCRIPTION = [
  "Send a message to another of the user's bots (named helpers in Golaam's Bots, each with its own chat, memory and job) and wait for its reply.",
  'Use it when the user writes @<bot-name>, or asks you to ask or tell another bot something, or when a teammate is better placed to do part of the work. Give the bot\'s name (an unknown name returns the list of bots) and the whole message: it does not see this conversation.',
  'Only for bots: an @name of a plugin or a service (Notion, an MCP server the user added) means that plugin\'s own tools, not this one.',
  'Relay what matters from the reply to the user, and say which bot it came from.',
].join('\n');

export const MESSAGE_BOT_ARGS = {
  bot: z.string().describe("the other bot's name, e.g. kit"),
  message: z.string().describe('everything the other bot needs; it does not see this conversation'),
};

/** Ask the server to deliver it; the answer is the words for the model. */
export async function sendToBot({ url, token, sessionID, bot, message, fetchImpl = fetch }) {
  try {
    const res = await fetchImpl(`${url}/api/bots/message`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-golaam-token': token },
      body: JSON.stringify({ sessionID, bot, message }),
    });
    if (!res.ok) return `The message could not be sent (Golaam answered ${res.status}).`;
    return (await res.json()).output ?? 'The message could not be sent.';
  } catch (err) {
    return `The message could not be sent: ${err.message}`;
  }
}

export default {
  id: 'golaam-bots',
  async server(_input, options = {}) {
    const { url, token } = options;
    if (!url || !token || !canDelegate() || !hasOwnBots(getConfigHomeDir())) return {};
    return {
      tool: {
        message_bot: {
          description: MESSAGE_BOT_DESCRIPTION,
          args: MESSAGE_BOT_ARGS,
          execute: async (args, context) => sendToBot({ url, token, sessionID: context.sessionID, bot: args.bot, message: args.message }),
        },
      },
    };
  },
};
