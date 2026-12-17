// ─────────────────────────────────────────────────────────────────────────────
// Golaam's ReachFetch tool, for OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// The work is golaam/src/services/reach/reach.ts (the old Golaam's tool, on
// the reach skill's helpers in golaam/skills/reach). It only reads, so it
// asks nothing. Offered only when a Python is there to run it: a tool that
// cannot work is never offered (OpenCode starts it, so a Python installed
// later shows on the next start).
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { findPython, REACH_BACKENDS, REACH_FETCH_DESCRIPTION, reachFetch } from '../src/services/reach/reach.ts';

export const reachArgs = {
  url: z.string().min(4).describe('The page, feed, repository or video to read.'),
  backend: z
    .enum(REACH_BACKENDS)
    .optional()
    .describe('Force a backend instead of routing by URL. `jina` renders a page that blocked a plain fetch. Default: auto.'),
};

export function reachPlugin({ python = findPython } = {}) {
  return {
    id: 'golaam-reach',
    async server() {
      if (!(await python())) return {};
      return {
        tool: {
          ReachFetch: { description: REACH_FETCH_DESCRIPTION, args: reachArgs, execute: (args, context) => reachFetch(args, { signal: context.abort }) },
        },
      };
    },
  };
}

export default reachPlugin();
