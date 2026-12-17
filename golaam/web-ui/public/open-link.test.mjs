import { expect, test } from 'bun:test';
import { parseOpen } from './open-link.mjs';

const TABS = ['accounts', 'memory', 'plugins'];

test('a section, or a Settings tab', () => {
  expect(parseOpen('activity', TABS)).toEqual({ section: 'activity' });
  expect(parseOpen('reach', TABS)).toEqual({ section: 'reach' });
  expect(parseOpen('settings:memory', TABS)).toEqual({ settings: 'memory' });
  expect(parseOpen('settings', TABS)).toEqual({ settings: null });
});

test('anything unknown, or nothing, opens nothing', () => {
  expect(parseOpen('settings:nope', TABS)).toBeNull();
  expect(parseOpen('javascript:alert(1)', TABS)).toBeNull();
  expect(parseOpen('', TABS)).toBeNull();
  expect(parseOpen(null, TABS)).toBeNull();
});

test("Golaam's own chat, where its desk tells what it noticed (board \"One Golaam\", step 1)", () => {
  expect(parseOpen('golaam')).toEqual({ bot: 'golaam' });
  expect(parseOpen('golaam:x')).toBeNull();
});
