import { expect, test } from 'bun:test';
import { localDeny, mentionedServers, mergeDeny } from './local-tools.mjs';

const toolIds = ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'list', 'task', 'skill', 'webfetch', 'todowrite', 'question', 'Browser', 'memory', 'MakePicture', 'message_bot', 'Schedule', 'Delegate', 'play_picks'];

test("a local model keeps the old six and the one-string tools; the rest is hidden", () => {
  const { tools } = localDeny({ toolIds, servers: [], message: 'hi' });
  expect(tools.sort()).toEqual(['Browser', 'Schedule', 'list', 'message_bot', 'question', 'skill', 'task', 'todowrite', 'webfetch'].sort());
  // play_picks too (live 2026-11-19: without it a local model asked for a film named shows from memory).
  for (const kept of ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'memory', 'MakePicture', 'Delegate', 'play_picks']) expect(tools).not.toContain(kept);
});

test('a plugin named with @ is offered for that message; the others are hidden', () => {
  const servers = ['higgsfield', 'my notes'];
  expect(mentionedServers('@higgsfield make a clip', servers)).toEqual(['higgsfield']);
  const { tools } = localDeny({ toolIds: [...toolIds, 'higgsfield_make_video'], servers, message: '@Higgsfield make a clip' });
  expect(tools).toContain('my_notes_*');
  expect(tools).not.toContain('higgsfield_*');
  expect(tools).not.toContain('higgsfield_make_video');
  expect(localDeny({ toolIds: [], servers, message: 'email me at a@higgsfield.com' }).tools).toContain('higgsfield_*');
});

test("a bot's switches and the local list join", () => {
  expect(mergeDeny({ tools: ['Browser'], skills: ['studio*'] }, { tools: ['task', 'Browser'], skills: [] })).toEqual({ tools: ['Browser', 'task'], skills: ['studio*'] });
  expect(mergeDeny({ tools: ['x'], skills: [] }, null)).toEqual({ tools: ['x'], skills: [] });
});
