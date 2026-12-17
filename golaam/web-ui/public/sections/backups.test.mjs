import { expect, test } from 'bun:test'
import { moved } from './backups.mjs'

test('a backup moves one place up or down; never past either end', () => {
  const list = ['a', 'b', 'c']
  expect(moved(list, 1, -1)).toEqual(['b', 'a', 'c'])
  expect(moved(list, 1, 1)).toEqual(['a', 'c', 'b'])
  expect(moved(list, 0, -1)).toEqual(list)
  expect(moved(list, 2, 1)).toEqual(list)
})
