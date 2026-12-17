// ─────────────────────────────────────────────────────────────────────────────
// After a tidy-up: "continue" only when there is something to continue
// ─────────────────────────────────────────────────────────────────────────────
// When a chat fills, OpenCode tidies it up by itself (session/compaction.ts):
// it asks the model for a summary, then sends a made-up user message,
// "Continue if you have next steps, or stop and ask for clarification if you
// are unsure how to proceed.", and the model answers that. Right when the
// model was in the middle of work (its last step ended in tool calls: the
// summary replaced what it was doing). Wrong after an answer that had already
// ended: there is nothing to continue, yet the model was called once more (one
// of the account's messages on ChatGPT Web; minutes on a local model) and its
// reply was drawn under the answer (the user, 2026-11-10: "a report about our
// chat instead of an answer").
//
// OpenCode asks its plugins before sending that message
// ("experimental.compaction.autocontinue"); it does not say how the last
// answer ended, so this plugin notes it from the engine's own events.
// The summary is never drawn as an answer either: routes/opencode.mjs
// (createTurnTranslator) and the page's "tidied up" line.
// ─────────────────────────────────────────────────────────────────────────────

const KEEP = 200;

/**
 * Whether the model is asked to go on after a tidy-up, by how its last real answer ended (OpenCode's
 * `finish`): "tool-calls" was the middle of work; anything else was an end. Unknown: as OpenCode decides.
 */
export function continuesAfterTidyUp(finish) {
  return finish === undefined || finish === 'tool-calls';
}

export default {
  id: 'golaam-tidy-up',
  async server() {
    const ended = new Map(); // sessionID -> how its last real answer ended
    return {
      event: async ({ event }) => {
        const info = event?.properties?.info;
        // The summary is an assistant message too (summary: true): it is not the answer and decides nothing.
        if (event?.type !== 'message.updated' || info?.role !== 'assistant' || info.summary === true || !info.sessionID || !info.finish) return;
        ended.delete(info.sessionID);
        ended.set(info.sessionID, info.finish);
        if (ended.size > KEEP) ended.delete(ended.keys().next().value);
      },
      'experimental.compaction.autocontinue': async (input, output) => {
        if (!continuesAfterTidyUp(ended.get(input?.sessionID))) output.enabled = false;
      },
    };
  },
};
