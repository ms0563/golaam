import { describe, expect, test } from 'bun:test';
import plugin, { continuesAfterTidyUp } from './tidy-up.mjs';

// The user, 2026-11-10 (ChatGPT Web, Luna): "I said 'Nothing much, I am just testing you' and got back a
// report about our chat (Objective, Important Details, Work State…) instead of an answer." When a chat
// fills, OpenCode asks the model for a summary and then sends a made-up message, "Continue if you have next
// steps, or stop and ask for clarification…", which the model answers. After an answer that had already
// ended there is nothing to continue: the reply ("there are no next steps") was drawn as part of Golaam's
// answer, and cost one more call (one of the account's ChatGPT messages; minutes on a local model).
describe('after a tidy-up, the model is asked to continue only when it was in the middle of work', () => {
  test('the rule: a step that ended in tool calls continues; an answer that ended does not; unknown is left to OpenCode', () => {
    expect(continuesAfterTidyUp('tool-calls')).toBe(true);
    expect(continuesAfterTidyUp('stop')).toBe(false);
    expect(continuesAfterTidyUp('length')).toBe(false);
    expect(continuesAfterTidyUp(undefined)).toBe(true);
  });

  const answered = (sessionID, finish, extra = {}) => ({ event: { type: 'message.updated', properties: { info: { id: `m-${Math.random()}`, sessionID, role: 'assistant', finish, ...extra } } } });

  test('through the hooks: the chat whose answer ended gets no "continue"; the one mid-work does', async () => {
    const hooks = await plugin.server();
    await hooks.event(answered('ses_done', 'stop'));
    await hooks.event(answered('ses_working', 'tool-calls'));
    // The summary itself ends with "stop": it is not the answer, and must not decide.
    await hooks.event(answered('ses_working', 'stop', { summary: true }));
    // A user's message and other events decide nothing.
    await hooks.event({ event: { type: 'message.updated', properties: { info: { sessionID: 'ses_working', role: 'user' } } } });
    await hooks.event({ event: { type: 'session.idle', properties: { sessionID: 'ses_working' } } });

    const ask = async sessionID => { const output = { enabled: true }; await hooks['experimental.compaction.autocontinue']({ sessionID }, output); return output.enabled; };
    expect(await ask('ses_done')).toBe(false);
    expect(await ask('ses_working')).toBe(true);
    expect(await ask('ses_never_seen')).toBe(true);
  });

  test('an answer still being written (no end yet) decides nothing', async () => {
    const hooks = await plugin.server();
    await hooks.event(answered('ses_a', 'tool-calls'));
    await hooks.event(answered('ses_a', undefined));
    const output = { enabled: true };
    await hooks['experimental.compaction.autocontinue']({ sessionID: 'ses_a' }, output);
    expect(output.enabled).toBe(true);
  });
});
