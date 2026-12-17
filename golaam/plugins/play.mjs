// ─────────────────────────────────────────────────────────────────────────────
// Golaam's picks for Play: the play_picks tool, for OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// Play v2, step 5 ("Picked for tonight"). The work is web-ui/play-picks.mjs,
// done by golaam-next's server (POST /api/play/picks/tool), which already
// reads the user's add-ons and their lists with its public-address pinning,
// and keeps the library (what was watched, My list, hidden add-ons). Claude on
// the plan reaches the same work through routes/claude-plan.mjs.
// Offered only while an installed add-on gives lists (the user, 2026-10-13: a
// tool nothing can use costs every message); the first such add-on installed,
// or the last removed, starts the engine again (routes/play.mjs). Not off the
// record (routes/opencode.mjs OFF_RECORD_DENY): picks are kept, with the words
// asked. Loaded with the server's address and key (routes/opencode.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { getConfigHomeDir } from '../engines/home.ts';
import { hasPlayLists, MAX_PICKS, PICKS_DESCRIPTION, PICKS_TOOL_NAME } from '../web-ui/play-picks.mjs';

export { PICKS_DESCRIPTION, PICKS_TOOL_NAME };

export const PLAY_PICKS_ARGS = {
  action: z.enum(['browse', 'pick']),
  type: z.enum(['movie', 'series']).optional().describe('browse: films or shows only'),
  genre: z.string().optional().describe('browse: one genre, e.g. Comedy'),
  query: z.string().optional().describe('browse: a title or a name to search for'),
  asked: z.string().optional().describe('pick: what the user asked for, in a few words'),
  picks: z.array(z.object({
    id: z.string().describe('the id exactly as browse gave it, e.g. movie:tt0063350'),
    why: z.string().describe('one line: why this one, for this user, now'),
  })).max(MAX_PICKS).optional().describe(`pick: 3 to ${MAX_PICKS} titles from browse`),
};

/** Ask the server to do it; the answer is the words for the model. */
export async function askPlay({ url, token, args, fetchImpl = fetch }) {
  try {
    const res = await fetchImpl(`${url}/api/play/picks/tool`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-golaam-token': token },
      body: JSON.stringify({ args }),
    });
    if (!res.ok) return `Play could not answer (Golaam answered ${res.status}).`;
    return (await res.json()).output ?? 'Play could not answer.';
  } catch (err) {
    return `Play could not answer: ${err.message}`;
  }
}

export default {
  id: 'golaam-play',
  async server(_input, options = {}) {
    const { url, token } = options;
    if (!url || !token || !hasPlayLists(getConfigHomeDir())) return {};
    return {
      tool: {
        [PICKS_TOOL_NAME]: {
          description: PICKS_DESCRIPTION,
          args: PLAY_PICKS_ARGS,
          execute: async args => askPlay({ url, token, args }),
        },
      },
    };
  },
};
