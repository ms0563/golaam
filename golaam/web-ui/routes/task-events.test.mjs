import { describe, expect, test } from 'bun:test';
import { reviewAnswer, taskRecorder } from './task-events.mjs';

describe("a review's decision, as the engine's answer", () => {
  test('approved runs; declined keeps its reason for the model', () => {
    expect(reviewAnswer({ behavior: 'allow', updatedInput: { command: 'ls' } }, { input: { command: 'ls' } })).toEqual({ behavior: 'allow' });
    expect(reviewAnswer({ behavior: 'deny', message: 'Nobody reviewed this within a day.' }, {})).toEqual({ behavior: 'deny', message: 'Nobody reviewed this within a day.' });
    expect(reviewAnswer(null, {})).toEqual({ behavior: 'deny', message: 'Declined.' });
  });
  test('a command the user changed goes back as "run this instead"', () => {
    const answer = reviewAnswer({ behavior: 'allow', updatedInput: { command: 'npm test -- --watch=false' } }, { toolName: 'Bash', input: { command: 'npm test' } });
    expect(answer).toEqual({ behavior: 'deny', message: 'The user changed this command before approving it. Run this instead: npm test -- --watch=false' });
  });
});

describe("the turn's events, as the task folder's files", () => {
  function recorder() {
    const written = [];
    let clock = 0;
    let first = 0;
    const send = taskRecorder({
      files: { lastText: t => written.push(['last', t]), doing: t => written.push(['doing', t]), progress: p => written.push(['progress', p]) },
      describeTool: (name, input) => `${name} ${input.file_path ?? ''}`.trim(),
      now: () => clock,
      onFirstReply: () => first++,
    });
    return { send, written, tick: ms => { clock += ms; }, first: () => first };
  }

  test('what it says, saved at most once a second', () => {
    const r = recorder();
    r.tick(2000);
    r.send('assistant_delta', { index: 0, text: 'Hel' });
    r.send('assistant_delta', { index: 0, text: 'lo' });
    r.tick(1500);
    r.send('assistant_delta', { index: 0, text: ' there' });
    expect(r.written).toEqual([['last', 'Hel'], ['last', 'Hello there']]);
    expect(r.first()).toBe(3);
  });

  test('a step in words; the to-do list counted, the current one by name', () => {
    const r = recorder();
    r.send('tool_call', { name: 'Write', input: { file_path: 'a.txt' } });
    r.send('tool_call', { name: 'TodoWrite', input: { todos: [
      { content: 'Read the brief', status: 'completed' },
      { content: 'Write the file', status: 'in_progress' },
      { content: 'Check it', status: 'pending' },
      { content: 'Dropped', status: 'cancelled' },
    ] } });
    expect(r.written[0]).toEqual(['doing', 'Write a.txt']);
    expect(r.written[1]).toEqual(['progress', {
      done: 1, total: 4, current: 'Write the file',
      steps: [
        { title: 'Read the brief', status: 'completed' },
        { title: 'Write the file', status: 'in_progress' },
        { title: 'Check it', status: 'pending' },
        { title: 'Dropped', status: 'pending' },
      ],
    }]);
  });
});
