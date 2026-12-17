// Settings and the page agree: each tab has its button, in order, and its
// panel in index.html, and every link into Settings names a real tab. Opening,
// switching and remembering a tab is covered by the page probes.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SETTINGS_TABS, SUB_PANELS, settingsTabFor } from './settings.mjs'

const html = readFileSync(new URL('../index.html', import.meta.url), 'latin1')
const buttons = [...html.matchAll(/class="settings-tab[^"]*"[^>]*data-tab="([^"]+)"/g)].map(m => m[1])
const panels = [...html.matchAll(/class="settings-panel"[^>]*data-tab="([^"]+)"/g)].map(m => m[1])
const links = [...html.matchAll(/data-open-settings="([^"]+)"/g)].map(m => m[1])

test('each tab has its button, in the same order', () => {
  expect(buttons).toEqual(SETTINGS_TABS)
})

test('each tab has its panel, and there are no others', () => {
  expect([...panels].sort()).toEqual([...SETTINGS_TABS, ...Object.keys(SUB_PANELS)].sort())
  // A page without a tab belongs to one that has one.
  for (const parent of Object.values(SUB_PANELS)) expect(SETTINGS_TABS).toContain(parent)
})

test('every "Change in Settings" link names a real tab', () => {
  expect(links.length).toBeGreaterThan(0)
  for (const tab of links) expect([...SETTINGS_TABS, ...Object.keys(SUB_PANELS)]).toContain(tab)
})

test('a tab remembered from before the grouping opens where its first part went; an unknown one, the first tab', () => {
  expect(settingsTabFor('connections')).toBe('accounts')
  expect(settingsTabFor('phone')).toBe('phone')
  expect(settingsTabFor('nonsense')).toBe('accounts')
  expect(settingsTabFor(null)).toBe('accounts')
  expect(settingsTabFor('local-models')).toBe('local-models')
})

// Board "Mail at the desk" (M2a): Your mail, its own place under Connect, beside Your phone.
test('Your mail is a tab under Connect, right after Your phone', () => {
  expect(SETTINGS_TABS.slice(0, 4)).toEqual(['accounts', 'phone', 'mail', 'plugins'])
  expect(settingsTabFor('mail')).toBe('mail')
})
