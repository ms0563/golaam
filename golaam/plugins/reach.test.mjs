import { expect, test } from 'bun:test';
import { reachPlugin } from './reach.mjs';

test('ReachFetch is offered only when a Python is there to run it', async () => {
  expect(await reachPlugin({ python: async () => null }).server()).toEqual({});
  const offered = await reachPlugin({ python: async () => 'python' }).server();
  expect(Object.keys(offered.tool)).toEqual(['ReachFetch']);
  expect(offered.tool.ReachFetch.description).toContain('Try WebFetch FIRST');
  expect(Object.keys(offered.tool.ReachFetch.args)).toEqual(['url', 'backend']);
});
