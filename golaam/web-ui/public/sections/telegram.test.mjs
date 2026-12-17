import { expect, test } from 'bun:test'
import { SEND_ROWS, spacedCode, stepStates } from './telegram.mjs'

test('the steps, as board 8 marks them', () => {
  expect(stepStates({ connected: false })).toEqual(['now', 'now', 'later'])
  expect(stepStates({ connected: true, pairing: { code: 'K7PX3QMA' } })).toEqual(['done', 'done', 'now'])
  expect(stepStates({ connected: true, owner: { name: 'Ada' } })).toEqual(['done', 'done', 'done'])
})

test('the code, spaced as the board shows it', () => {
  expect(spacedCode('K7PX3QMA')).toBe('K7PX 3QMA')
})

test('one switch for each thing the phone can get', () => {
  expect(SEND_ROWS.map(([key]) => key)).toEqual(['new', 'needsYou', 'finished', 'chat'])
})
