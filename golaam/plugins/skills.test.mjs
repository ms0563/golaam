import { describe, expect, test } from 'bun:test';
import { preparerFor, skillsPlugin } from './skills.mjs';

// The hooks with a fake preparer: nothing is seeded, nothing runs.
const fake = [[name => name.startsWith('studio'), async text => `READY ${text}`]];

describe("Golaam's skills, made ready when they run", () => {
  test('a command of the family: its text part is made ready; any other is left alone', async () => {
    const hooks = await skillsPlugin({ preparers: fake }).server();
    const parts = [{ type: 'file', url: 'file:///x.png' }, { type: 'text', text: 'Clean {{STUDIO_DIR}}' }];
    await hooks['command.execute.before']({ command: 'studio-clean', sessionID: 's', arguments: '' }, { parts });
    expect(parts[1].text).toBe('READY Clean {{STUDIO_DIR}}');
    const other = [{ type: 'text', text: 'review this' }];
    await hooks['command.execute.before']({ command: 'review', sessionID: 's', arguments: '' }, { parts: other });
    expect(other[0].text).toBe('review this');
  });

  test('the model opening one (the skill tool): its result is made ready; other tools are left alone', async () => {
    const hooks = await skillsPlugin({ preparers: fake }).server();
    const out = { title: 'Loaded skill: studio', output: '<skill_content name="studio">…', metadata: {} };
    await hooks['tool.execute.after']({ tool: 'skill', sessionID: 's', callID: 'c', args: { name: 'studio' } }, out);
    expect(out.output).toBe('READY <skill_content name="studio">…');
    const read = { title: 'x', output: 'studio', metadata: {} };
    await hooks['tool.execute.after']({ tool: 'read', sessionID: 's', callID: 'c', args: { name: 'studio' } }, read);
    expect(read.output).toBe('studio');
    const reach = { title: 'x', output: 'reach text', metadata: {} };
    await hooks['tool.execute.after']({ tool: 'skill', sessionID: 's', callID: 'c', args: { name: 'reach' } }, reach);
    expect(reach.output).toBe('reach text');
  });

  test('Studio, Job search and the study side (/prepare) are in the shipped table', () => {
    expect(preparerFor('studio-clean')).toBeFunction();
    expect(preparerFor('apply')).toBeFunction();
    expect(preparerFor('prepare')).toBeFunction();
    expect(preparerFor('reach')).toBeNull();
  });
});
