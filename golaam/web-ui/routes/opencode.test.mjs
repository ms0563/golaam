import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import { createTurnTranslator, translateTool } from './opencode.mjs';

// A real turn, recorded from OpenCode's server (see the fixture's `recorded`):
// NVIDIA reads discount.js with the `read` tool, then answers in one sentence.
const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/opencode-turn.json', import.meta.url), 'utf8'));

function replay(events, sessionID = fixture.sessionID, media) {
  const tr = createTurnTranslator({ sessionID, media });
  const out = events.flatMap(e => tr.push(e));
  return { tr, out, names: out.map(([name]) => name) };
}

describe('a recorded OpenCode turn, as the page sees it', () => {
  const { tr, out, names } = replay(fixture.events);

  test('the streamed words are exactly the answer', () => {
    const text = out.filter(([n]) => n === 'assistant_delta').map(([, d]) => d.text).join('');
    expect(text).toBe(fixture.finalText);
    expect(tr.resultText()).toBe(fixture.finalText);
  });

  test('the read is one step the page knows: Read, with file_path', () => {
    const calls = out.filter(([n]) => n === 'tool_call');
    expect(calls).toHaveLength(1);
    expect(calls[0][1].name).toBe('Read');
    expect(calls[0][1].input.file_path.endsWith('discount.js')).toBe(true);
    const results = out.filter(([n]) => n === 'tool_result');
    expect(results).toHaveLength(1);
    expect(results[0][1].id).toBe(calls[0][1].id);
    expect(results[0][1].isError).toBe(false);
    expect(results[0][1].content).toContain('price');
    expect(names.indexOf('tool_call')).toBeLessThan(names.indexOf('tool_result'));
  });

  test('what the model thought goes to the thoughts, not the answer', () => {
    expect(names).toContain('thinking_delta');
  });

  test('text after a step starts a new paragraph', () => {
    const indexes = out.filter(([n]) => n === 'assistant_delta').map(([, d]) => d.index);
    expect(indexes.length).toBeGreaterThan(0);
    expect(indexes.every(i => i.startsWith('1-'))).toBe(true);
  });

  test('the user\'s own message is never echoed as the answer', () => {
    const text = out.filter(([n]) => n === 'assistant_delta').map(([, d]) => d.text).join('');
    expect(text).not.toContain('Read discount.js, then tell me');
  });

  test('steps, tokens and the model are counted for done', () => {
    expect(tr.totals.steps).toBe(2);
    expect(tr.totals.tokens.input).toBeGreaterThan(0);
    expect(tr.model).toBe('nvidia/nemotron-3-super-120b-a12b');
  });

  test('another chat\'s events are not this chat\'s', () => {
    expect(replay(fixture.events, 'ses_someone_else').out).toEqual([]);
  });
});

describe('what the recording did not cover', () => {
  const S = 'ses_x';
  const assistant = { type: 'message.updated', properties: { sessionID: S, info: { id: 'msg_a', role: 'assistant', modelID: 'm' } } };
  const tool = (status, extra = {}) => ({
    type: 'message.part.updated',
    properties: { sessionID: S, part: { id: 'prt_t', messageID: 'msg_a', sessionID: S, type: 'tool', tool: 'bash', callID: 'call_1', state: { status, input: { command: 'exit 3' }, ...extra } } },
  });

  test('a failed step is a failed tool_result, with its error', () => {
    const { out } = replay([assistant, tool('running'), tool('error', { error: 'exit code 3' })], S);
    expect(out.map(([n]) => n)).toEqual(['tool_call', 'tool_result']);
    expect(out[0][1]).toMatchObject({ name: 'Bash', input: { command: 'exit 3' } });
    expect(out[1][1]).toMatchObject({ id: 'call_1', isError: true, content: 'exit code 3', images: [] });
  });

  test('a step is announced once, however many updates it gets', () => {
    const { out } = replay([assistant, tool('pending'), tool('running'), tool('running'), tool('completed', { output: 'ok' })], S);
    expect(out.map(([n]) => n)).toEqual(['tool_call', 'tool_result']);
  });

  test('pictures a step names are found by the page\'s own finder', () => {
    const media = { findImagePaths: c => (c.includes('.png') ? ['/p/a.png'] : []) };
    const { out } = replay([assistant, tool('running'), tool('completed', { output: 'saved /p/a.png' })], S, media);
    expect(out[1][1].images).toEqual(['/p/a.png']);
  });

  test('Stop is not an error; a real failure says what happened', () => {
    const aborted = { type: 'session.error', properties: { sessionID: S, error: { name: 'MessageAbortedError', data: {} } } };
    const failed = { type: 'session.error', properties: { sessionID: S, error: { name: 'APIError', data: { message: 'rate limited' } } } };
    expect(replay([aborted], S).out).toEqual([]);
    expect(replay([failed], S).out).toEqual([['error', { message: 'rate limited' }]]);
  });

  // Break-it M11 (2026-10-30): a model that took over 5 minutes to start answering was tried again by
  // the engine (session.status "retry", up to 6 tries), but the page heard nothing and showed "Thinking",
  // then "(no response)". Measured 2026-11-05 on the real engine with a pretend slow model.
  test("the engine trying again is told, with its reason; another chat's is not", () => {
    const retry = { type: 'session.status', properties: { sessionID: S, status: { type: 'retry', attempt: 1, message: 'Provider response headers timed out after 300000ms', next: 1793838962633 } } };
    const busy = { type: 'session.status', properties: { sessionID: S, status: { type: 'busy' } } };
    const elsewhere = { type: 'session.status', properties: { sessionID: 'ses_other', status: { type: 'retry', attempt: 2, message: 'x', next: 1 } } };
    expect(replay([busy, retry, busy, elsewhere], S).out).toEqual([
      ['retrying', { attempt: 1, message: 'Provider response headers timed out after 300000ms', next: 1793838962633 }],
    ]);
  });

  // The user, 2026-11-10: "got back a report about our chat (Objective, Important Details, Work State…)
  // instead of an answer". When a chat fills, OpenCode asks the model for a summary (an assistant message
  // marked summary: true); every word of it was drawn as Golaam's answer. Reproduced with a pretend model.
  test('a tidy-up is never the answer: its summary is not drawn, the page is told once that the chat was tidied', () => {
    const delta = (partID, messageID, text) => ({ type: 'message.part.delta', properties: { sessionID: S, messageID, partID, field: 'text', delta: text } });
    const part = (id, messageID) => ({ type: 'message.part.updated', properties: { sessionID: S, part: { id, messageID, sessionID: S, type: 'text', text: '' } } });
    const summary = { type: 'message.updated', properties: { sessionID: S, info: { id: 'msg_s', role: 'assistant', modelID: 'm', summary: true } } };
    const whole = { type: 'message.part.updated', properties: { sessionID: S, part: { id: 'prt_s2', messageID: 'msg_s', sessionID: S, type: 'text', text: '## Blocked\nNothing.', time: { start: 1, end: 2 } } } };
    const { tr, out } = replay([
      assistant, part('prt_a', 'msg_a'), delta('prt_a', 'msg_a', 'Hello there.'),
      summary, part('prt_s', 'msg_s'), delta('prt_s', 'msg_s', '## Objective\nThe user is testing.'), summary, whole,
    ], S);
    expect(out).toEqual([
      ['assistant_delta', { index: '0-prt_a', text: 'Hello there.' }],
      ['tidied', {}],
    ]);
    // What the phone, a bot or a background run takes as the answer is the answer, never the summary.
    expect(tr.resultText()).toBe('Hello there.');
  });

  test('a provider that does not stream still shows its answer', () => {
    const done = { type: 'message.part.updated', properties: { sessionID: S, part: { id: 'prt_x', messageID: 'msg_a', sessionID: S, type: 'text', text: 'Hello.', time: { start: 1, end: 2 } } } };
    const { out } = replay([assistant, done], S);
    expect(out).toEqual([['assistant_delta', { index: '0-prt_x', text: 'Hello.' }]]);
  });
});

describe('OpenCode tool names, as the page knows them', () => {
  test('the common tools and their fields', () => {
    expect(translateTool('read', { filePath: 'a.js', offset: 2 })).toEqual({ name: 'Read', input: { file_path: 'a.js', offset: 2, limit: undefined } });
    // Claude on the plan's calls to Golaam's tools carry the same names as every other model's.
    expect(translateTool('mcp__golaam__MakePicture', { action: 'list' })).toEqual({ name: 'MakePicture', input: { action: 'list' } });
    expect(translateTool('mcp__golaam__browser', { action: 'open' }).name).toBe('Browser');
    expect(translateTool('mcp__golaam__reach_fetch', {}).name).toBe('ReachFetch');
    expect(translateTool('mcp__golaam__memory', {}).name).toBe('memory');
    expect(translateTool('mcp__deepwiki__ask', {}).name).toBe('mcp__deepwiki__ask');
    expect(translateTool('edit', { filePath: 'a.js', oldString: 'x', newString: 'y' }).input).toMatchObject({ file_path: 'a.js', old_string: 'x', new_string: 'y' });
    expect(translateTool('write', { filePath: 'a.js', content: 'z' })).toEqual({ name: 'Write', input: { file_path: 'a.js', content: 'z' } });
    expect(translateTool('glob', { pattern: '*.js' })).toEqual({ name: 'Glob', input: { pattern: '*.js' } });
  });

  test('an unknown tool keeps its name and input', () => {
    expect(translateTool('mcp_thing', { a: 1 })).toEqual({ name: 'mcp_thing', input: { a: 1 } });
  });
});
