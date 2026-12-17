// ─────────────────────────────────────────────────────────────────────────────
// Golaam's web search tools, for OpenCode: SerperSearch and ExaSearch
// ─────────────────────────────────────────────────────────────────────────────
// The work is golaam/src/services/search/search.ts (the old Golaam's two
// tools). Each is offered only when its key is saved (Settings > Keys):
// read when OpenCode starts, and the engine restarts when one is saved or
// removed (routes/connections.mjs), so a tool that cannot work never shows.
//
// And the old Golaam's rule that makes a model USE them (src/constants/
// prompts.ts liveDataInstruction): asked anything current, search first. Golaam-
// Next ran on OpenCode's instructions, which never mention search, and GPT-4.1,
// asked about the news, fetched google.com (always refused), gave up and said
// the news was unconfirmed (the user, 2026-10-11). The rule names only the
// search tools this engine offers (the old /golaam: naming a missing tool makes
// a model call it). It is added to the end of the last instruction block, so
// the model still gets the same blocks as before.
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { EXA_DESCRIPTION, exaSearch, isSearchBackendConfigured, SERPER_DESCRIPTION, serperSearch } from '../src/services/search/search.ts';

const query = z.string().min(2).describe('The web search query to execute');

/** A search's text, or its failure in one sentence (never a thrown error mid-chat). */
async function answer(run) {
  try {
    return await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** The old Golaam's live-data rule, for the search tools offered (Serper first, as there). */
export function liveDataRule(names) {
  if (!names.length) {
    return 'You have no web search in this configuration. If the user asks for current events, prices, company information, news, product availability, or any other live/current data, say briefly that you cannot search the web and suggest saving SERPER_API_KEY or EXA_API_KEY in Settings > Keys (both have free tiers).';
  }
  const which = names.length > 1
    ? 'Use whichever search tool is available to you; when both are offered, SerperSearch suits exact wording and ExaSearch suits open questions.'
    : `Use ${names[0]}.`;
  return `When the user asks for current, live, or real-time information from the web - such as company lists, news, prices, market data, product availability, software releases, regulations, schedules, or anything that may have changed recently - you MUST search the web automatically before answering. Treat this as required even if the user does not name a search tool. ${which} Use the results to answer with current information, and reply in the same language the user asked in.`;
}

/** The rule added once, at the end of the last instruction block (no new block). */
export function withLiveDataRule(system, rule) {
  if (!system.length) return [rule];
  if (system.some(s => s.includes(rule))) return system;
  return [...system.slice(0, -1), `${system.at(-1)}\n\n${rule}`];
}

export default {
  id: 'golaam-search',
  async server() {
    const tool = {};
    if (isSearchBackendConfigured('serper')) {
      tool.SerperSearch = { description: SERPER_DESCRIPTION, args: { query }, execute: (args, context) => answer(() => serperSearch(args.query, { signal: context.abort })) };
    }
    if (isSearchBackendConfigured('exa')) {
      tool.ExaSearch = { description: EXA_DESCRIPTION, args: { query }, execute: (args, context) => answer(() => exaSearch(args.query, { signal: context.abort })) };
    }
    const rule = liveDataRule(Object.keys(tool));
    return {
      ...(Object.keys(tool).length ? { tool } : {}),
      'experimental.chat.system.transform': async (input, output) => {
        // A chat only: OpenCode also runs this hook to write a new agent's profile (agent.ts), with no session.
        if (!input?.sessionID) return;
        const next = withLiveDataRule(output.system, rule);
        output.system.splice(0, output.system.length, ...next);
      },
    };
  },
};
