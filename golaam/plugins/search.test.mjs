import { afterEach, describe, expect, test } from 'bun:test';
import plugin, { liveDataRule, withLiveDataRule } from './search.mjs';
import identity, { WRITING, golaamMap } from './identity.mjs';

const saved = { SERPER_API_KEY: process.env.SERPER_API_KEY, EXA_API_KEY: process.env.EXA_API_KEY };
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });

const keys = (serper, exa) => {
  if (serper) process.env.SERPER_API_KEY = 'serper-test'; else delete process.env.SERPER_API_KEY;
  if (exa) process.env.EXA_API_KEY = 'exa-test'; else delete process.env.EXA_API_KEY;
};

/** What the model is told, through every hook in the engine's order (search before identity, routes/opencode.mjs). */
async function instructions(input = { sessionID: 'ses_1', model: {} }) {
  const output = { system: ["You are opencode, an interactive CLI tool.\nWorking directory: C:\\x"] };
  for (const p of [plugin, identity]) await (await p.server())['experimental.chat.system.transform']?.(input, output);
  return output.system;
}

test('a search tool is offered only when its key is saved', async () => {
  keys(false, false);
  expect((await plugin.server()).tool).toBeUndefined();
  keys(false, true);
  expect(Object.keys((await plugin.server()).tool)).toEqual(['ExaSearch']);
  keys(true, true);
  expect(Object.keys((await plugin.server()).tool)).toEqual(['SerperSearch', 'ExaSearch']);
});

describe("the old Golaam's live-data rule (the user, 2026-10-11: GPT-4.1 fetched google.com and said the news was unconfirmed)", () => {
  test('asked anything current, the model must search first, naming only the tools it holds', async () => {
    keys(true, true);
    const both = (await instructions()).join('\n');
    expect(both).toContain('you MUST search the web automatically before answering');
    expect(both).toContain('SerperSearch suits exact wording and ExaSearch suits open questions');
    keys(false, true);
    const exa = (await instructions()).join('\n');
    expect(exa).toContain('Use ExaSearch.');
    expect(exa).not.toContain('SerperSearch');
  });

  test('no search key: it says so and where to save one, never a tool it does not hold', async () => {
    keys(false, false);
    const none = (await instructions()).join('\n');
    expect(none).toContain('You have no web search in this configuration');
    expect(none).toContain('Settings > Keys');
    expect(none).not.toMatch(/Use (SerperSearch|ExaSearch)/);
  });

  test('the same blocks as before: identity, its map, then OpenCode\'s with the rule at its end; once, even run again', async () => {
    keys(true, false);
    const system = await instructions();
    expect(system).toHaveLength(3);
    expect(system[0]).toStartWith('You are Golaam');
    expect(system[1]).toBe(golaamMap());
    expect(system[2]).toStartWith('You are Golaam, an assistant.\nWorking directory: C:\\x\n\n');
    // Golaam's writing rules come after it (identity runs after search): both end the last block.
    expect(system[2]).toEndWith(`${liveDataRule(['SerperSearch'])}\n\n${WRITING}`);
    expect(withLiveDataRule(system, liveDataRule(['SerperSearch']))).toEqual(system);
  });

  test("not in a new agent's profile (OpenCode runs the hook there with no chat)", async () => {
    keys(true, true);
    const system = await instructions({ model: {} });
    expect(system.join('\n')).not.toContain('MUST search the web');
  });
});
