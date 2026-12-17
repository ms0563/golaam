// ─────────────────────────────────────────────────────────────────────────────
// Golaam's Browser tool, for OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// The work is golaam/src/services/browser/browserTool.ts (the old Golaam's
// tool on golaam-next's own browser). Here it only asks before acting on a
// page, through OpenCode's own question (the chat's card, or a background
// task's review): the card shows the Browser step, and the page reads the
// picture with the element ringed from the browser's ask file
// (GET /api/browser/ask). An "Always on this site" skips the question. A
// step for real (board H1: sends, pays, submits, signs, deletes) asks on its
// own permission, browser_real, which every mode shows the user, Bypass too,
// and nothing answers by itself (web-ui/routes/opencode-modes.mjs). A
// screenshot comes back as a picture the model sees.
// ─────────────────────────────────────────────────────────────────────────────
import { z } from 'zod';
import { browserAvailable } from '../src/services/browser/golaamBrowser.ts';
import { BROWSER_ACTIONS, BROWSER_DESCRIPTION, browserAction, browserPermission } from '../src/services/browser/browserTool.ts';

/** The ask for a browser step for real (web-ui/routes/opencode-modes.mjs BROWSER_REAL, kept equal by browser.test.mjs). */
export const BROWSER_REAL = 'browser_real';

/**
 * A step on a site Golaam's browser is signed in to (security review H2): asked under this pattern,
 * which Bypass asks about too (web-ui/routes/opencode-modes.mjs SIGNED_IN, kept equal by browser.test.mjs).
 */
export const SIGNED_IN = 'signed-in:';

const NOT_ALLOWED = 'The user did not allow this step. Do not try another way to do the same thing.';

/** One step: asked about first when it acts, then done. */
export async function runBrowser(args, context, { permission = browserPermission, action = browserAction } = {}) {
  const verdict = await permission(args);
  if (verdict.behavior === 'deny') return verdict.message;
  const real = verdict.behavior === 'ask' && verdict.real?.length > 0;
  if (real) {
    try {
      await context.ask({
        permission: BROWSER_REAL,
        patterns: [verdict.host],
        // Never "always": each step for real is the user's yes on that step.
        always: [],
        metadata: {
          // The Next page's card (public/sections/browser.mjs) lists the reasons.
          card: { toolName: 'Browser', input: { ...args, question: verdict.question, real: verdict.real } },
          // The Next terminal's card (OpenCode's ask card, a tool's own words: packages/tui util/ask-words.ts).
          askCard: {
            lead: 'For real',
            what: verdict.what,
            lines: [`on ${verdict.host}`, ...verdict.real],
            answers: { once: 'Yes, do it', no: 'No', tell: 'No, and tell Golaam what to do instead' },
          },
        },
      });
    } catch (err) {
      const feedback = typeof err?.feedback === 'string' ? err.feedback.trim() : '';
      if (feedback) return `Not done. The user said: ${feedback}`;
      if (err?._tag === 'PermissionDeniedError') return 'Not done: this step does something for real, and only the user can say yes to it, but nobody can answer here. Tell the user what you would have done, and stop.';
      return NOT_ALLOWED;
    }
  } else if (verdict.behavior === 'ask') {
    try {
      const pattern = verdict.signedIn ? `${SIGNED_IN}${verdict.host}` : verdict.host;
      await context.ask({
        permission: 'browser',
        patterns: [pattern],
        always: [pattern],
        metadata: {
          card: { toolName: 'Browser', input: { ...args, question: verdict.question } },
          // The Next terminal's card names the step: "Golaam wants to click “Apply”" (packages/tui ask-words.ts).
          browserAsk: { what: verdict.what, on: verdict.host, ...(args.step ? { step: args.step } : {}) },
        },
      });
    } catch {
      return NOT_ALLOWED;
    }
  }
  const result = await action(args, ...(real ? [{ confirmed: true }] : []));
  if (!result.image) return result.message;
  return {
    output: result.message,
    attachments: [{ type: 'file', mime: result.image.type, url: `data:${result.image.type};base64,${result.image.base64}`, filename: `${result.tab ?? 'page'}.jpg` }],
  };
}

export default {
  id: 'golaam-browser',
  async server() {
    // Needs Chrome, Edge or Brave on this computer.
    if (!browserAvailable()) return {};
    return {
      tool: {
        Browser: {
          description: BROWSER_DESCRIPTION,
          args: {
            action: z.enum(BROWSER_ACTIONS),
            step: z.string().optional().describe('a few words for the user: what this step is for'),
            url: z.string().optional().describe('open: the address; hand_over: the page to give the user (optional)'),
            new_tab: z.boolean().optional().describe('open: in a new tab'),
            tab: z.string().optional().describe('a tab id from an earlier result; default: the tab used last'),
            query: z.string().optional().describe('snapshot: keep only lines containing all these words'),
            full: z.boolean().optional().describe('snapshot: the whole tree, not only what can be used'),
            max_chars: z.number().optional().describe('text: how much at most (default 30000)'),
            ref: z.string().optional().describe('click, type, select: the element’s reference from the latest snapshot, like e12'),
            text: z.string().optional().describe('type: what to type (it replaces what the field holds)'),
            submit: z.boolean().optional().describe('type: press Enter after'),
            option: z.string().optional().describe('select: the option’s label'),
            key: z.string().optional().describe('press: Enter, Tab, Escape, an arrow, Home, End, PageUp, PageDown, Space, Backspace or Delete'),
            direction: z.enum(['down', 'up']).optional().describe('scroll: which way (default down)'),
            for_real: z.string().optional().describe('click, type, select, press: what this step does for real, in a few words, when it sends, pays, submits, signs, deletes or books something'),
          },
          execute: (args, context) => runBrowser(args, context),
        },
      },
    };
  },
};
