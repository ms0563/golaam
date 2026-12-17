import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import plugin, { askKey } from './keys.mjs';

// Board "Several keys, compared": the engine asks Golaam's server for the chat's key per request.
describe("a chat's key, handed to each request", () => {
  const answering = (body, ok = true) => async (url, init) => {
    answering.last = { url, init };
    return { ok, json: async () => body };
  };

  test('asks with the secret, never the page token, and sets the header the server names', async () => {
    const fetchImpl = answering({ ok: true, header: { name: 'Authorization', value: 'Bearer k2' } });
    const header = await askKey({ url: 'http://127.0.0.1:1', secret: 's3cret', provider: 'nvidia', model: 'nemotron', npm: '@ai-sdk/openai-compatible', sessionID: 'ses_a', messageID: 'msg_u', fetchImpl });
    expect(header).toEqual({ name: 'Authorization', value: 'Bearer k2' });
    expect(answering.last.url).toBe('http://127.0.0.1:1/api/keys/pick');
    expect(answering.last.init.headers['x-golaam-engine-key']).toBe('s3cret');
    expect(JSON.parse(answering.last.init.body)).toEqual({ provider: 'nvidia', model: 'nemotron', npm: '@ai-sdk/openai-compatible', sessionID: 'ses_a', messageID: 'msg_u' });
  });

  test("the engine's own key (nothing set) when the server says so, refuses, or cannot be reached", async () => {
    expect(await askKey({ url: 'u', secret: 's', fetchImpl: answering({ ok: true, header: null }) })).toBe(null);
    expect(await askKey({ url: 'u', secret: 's', fetchImpl: answering({}, false) })).toBe(null);
    expect(await askKey({ url: 'u', secret: 's', fetchImpl: async () => { throw new Error('down'); } })).toBe(null);
  });

  test('no address or secret: no key per request (commands still never get the keys, security M2)', async () => {
    expect(Object.keys(await plugin.server({}, {}))).toEqual(['shell.env']);
    expect(Object.keys(await plugin.server({}, { url: 'u', secret: 's' })).sort()).toEqual(['chat.headers', 'shell.env']);
  });
});

// Security review M2: a command the AI runs (OpenCode's shell tool, the terminal's ! and its pane, all
// through the shell.env hook) gets no key Golaam put into the environment, nor the engine's password,
// its config (it carries the page's token and the key secret), nor the page's token. Everything else
// stays. A key saved after the engine started is in the key file, so the file is read each time.
describe('a command the AI runs never gets your keys', () => {
  const run = async (options, env) => {
    const hooks = await plugin.server({}, options);
    const output = { env: {} };
    const saved = { ...process.env };
    Object.assign(process.env, env);
    try {
      await hooks['shell.env']?.({ cwd: '/w' }, output);
    } finally {
      for (const k of Object.keys(env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
    return output.env;
  };

  test("Golaam's keys, its password, config and token are blanked; the rest is left alone", async () => {
    const home = mkdtempSync(join(tmpdir(), 'gn-keys-env-'));
    try {
      writeFileSync(join(home, '.env'), '# Golaam\nOPENROUTER_API_KEY=sk-or-v1-x\nGEMINI_API_KEY=g\nMY_CUSTOM_KEY=c\n');
      const env = await run({ url: 'http://127.0.0.1:1', secret: 's', home }, {
        OPENROUTER_API_KEY: 'sk-or-v1-x', GEMINI_API_KEY: 'g', GOOGLE_GENERATIVE_AI_API_KEY: 'g', MY_CUSTOM_KEY: 'c',
        CLAUDE_CODE_OAUTH_TOKEN: 'plan', OPENCODE_SERVER_PASSWORD: 'pw', OPENCODE_CONFIG_CONTENT: '{"plugin":[["bots",{"token":"t"}]]}', GOLAAM_WEB_TOKEN: 't',
        PATH_FOR_TEST: '/usr/bin', LANG_FOR_TEST: 'bn_BD.UTF-8',
      });
      for (const name of ['OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_GENERATIVE_AI_API_KEY', 'MY_CUSTOM_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'OPENCODE_SERVER_PASSWORD', 'OPENCODE_CONFIG_CONTENT', 'GOLAAM_WEB_TOKEN']) {
        expect(env[name]).toBe('');
      }
      expect('PATH_FOR_TEST' in env).toBe(false);
      expect('LANG_FOR_TEST' in env).toBe(false);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('a key saved after the engine started is blanked too (the file is read each time)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'gn-keys-env-'));
    try {
      const hooks = await plugin.server({}, { home });
      writeFileSync(join(home, '.env'), 'NEW_API_KEY=n\n');
      process.env.NEW_API_KEY = 'n';
      const output = { env: {} };
      await hooks['shell.env']({ cwd: '/w' }, output);
      delete process.env.NEW_API_KEY;
      expect(output.env.NEW_API_KEY).toBe('');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
