import { describe, expect, test } from 'bun:test'
import { createOllama, keepAliveFor, shortToolWords, TOOL_WORDS_MAX } from './index.mjs'
import { TITLES_MODEL } from '../titles.mjs'

const text = t => ({ type: 'text', text: t })

async function read(stream) {
  const parts = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
  }
  return parts
}

describe("Golaam's provider for local models (Ollama)", () => {
  // The user, 2026-11-10: a local model is "painfully slow". Measured: OpenCode named the chat by asking the
  // chat model itself (the provider had no small model), and that request reached Ollama BEFORE the question:
  // Ollama does one thing at a time, so the answer waited behind the title (9 of 25 minutes without a GPU).
  test('a chat title never reaches Ollama: named from the user\'s own first line, on this computer', async () => {
    const asked = []
    const provider = createOllama({ baseURL: 'http://127.0.0.1:9/api', fetch: async (...args) => { asked.push(args); throw new Error('a title must not ask Ollama') } })
    const prompt = [
      { role: 'system', content: 'You are a title generator.' },
      { role: 'user', content: [text('Generate a title for this conversation:\n')] },
      { role: 'user', content: [text('Can you tell me the difference between Socialism and Communism?\nIn short.')] },
    ]
    for (const model of [provider.languageModel(TITLES_MODEL), provider(TITLES_MODEL)]) {
      const { stream } = await model.doStream({ prompt })
      const parts = await read(stream)
      expect(parts.filter(p => p.type === 'text-delta').map(p => p.delta).join('')).toBe('Can you tell me the difference between Socialism and Comm...')
      expect(parts.at(-1).type).toBe('finish')
      expect((await model.doGenerate({ prompt })).content).toEqual([text('Can you tell me the difference between Socialism and Comm...')])
    }
    expect(asked).toEqual([])
  })

  // The user, 2026-11-10: "painfully slow". Measured on the request Golaam sent Ollama: 8 tools were 15.9 of
  // its 21.9 KB (the shell tool's manual alone 4.7 KB), so a local model read ~4,800 tokens before its first
  // word (41 s with a GPU, minutes without). The old Golaam kept only the opening of each description for a
  // local model (its ollama.ts shortenForOllama): "style guidance Sonnet needs but local models will be
  // confused by".
  test('a tool is described to a local model by its opening: the first paragraph, whole lines, 600 characters at most', () => {
    expect(shortToolWords('Writes a file to the local filesystem.')).toBe('Writes a file to the local filesystem.');
    expect(shortToolWords('Executes a given bash command.\n\nBe aware: OS: win32, Shell: bash\n\n' + 'Rules. '.repeat(600))).toBe('Executes a given bash command.');
    // A long first paragraph: its whole lines while they fit, never a line cut in the middle.
    const lines = Array.from({ length: 12 }, (_, i) => `- line ${i + 1} ${'x'.repeat(88)}`);
    const short = shortToolWords(lines.join('\n'));
    expect(short).toBe(lines.slice(0, 6).join('\n'));
    expect(short.length).toBeLessThanOrEqual(TOOL_WORDS_MAX);
    // One endless line: its first sentence; without one, cut, and it says so.
    expect(shortToolWords(`Reads a file. ${'More words here. '.repeat(80)}`)).toBe('Reads a file.');
    expect(shortToolWords('y'.repeat(900))).toBe(`${'y'.repeat(TOOL_WORDS_MAX - 1)}…`);
    expect(shortToolWords('')).toBe('');
    expect(shortToolWords(undefined)).toBe('');
  });

  const manual = `Executes a given bash command in a persistent shell session.\n\n${'Usage notes that only a large model follows. '.repeat(100)}`;
  const tools = [{ type: 'function', name: 'bash', description: manual, inputSchema: { type: 'object', properties: { command: { type: 'string', description: 'The command to execute' } }, required: ['command'] } }];
  const prompt = [{ role: 'user', content: [text('list the files')] }];
  /** A pretend Ollama: what it was sent, and one short answer. */
  function pretend() {
    const sent = [];
    const fetch = async (url, init) => {
      const body = JSON.parse(init.body);
      sent.push(body);
      const done = { model: 'qwen2.5:7b', created_at: '2026-11-10T00:00:00Z', message: { role: 'assistant', content: '' }, done: true, done_reason: 'stop', prompt_eval_count: 1, eval_count: 1 };
      if (body.stream === false) return new Response(JSON.stringify({ ...done, message: { role: 'assistant', content: 'ok' } }), { headers: { 'content-type': 'application/json' } });
      return new Response(`${JSON.stringify({ ...done, message: { role: 'assistant', content: 'ok' }, done: false })}\n${JSON.stringify(done)}\n`, { headers: { 'content-type': 'application/x-ndjson' } });
    };
    return { sent, fetch };
  }

  test('what Ollama is sent: each tool with its opening only, its parameters untouched', async () => {
    const { sent, fetch } = pretend();
    const model = createOllama({ baseURL: 'http://127.0.0.1:9/api', fetch }).languageModel('qwen2.5:7b');
    await read((await model.doStream({ prompt, tools })).stream);
    await model.doGenerate({ prompt, tools });
    expect(sent.length).toBe(2);
    for (const body of sent) {
      expect(body.tools[0].function.name).toBe('bash');
      expect(body.tools[0].function.description).toBe('Executes a given bash command in a persistent shell session.');
      expect(body.tools[0].function.parameters.properties.command.description).toBe('The command to execute');
      expect(body.tools[0].function.parameters.required).toEqual(['command']);
    }
    // The tools OpenCode handed over are not changed under its feet.
    expect(tools[0].description).toBe(manual);
  });

  test('GOLAAM_LOCAL_ALL_TOOLS=1 (a bigger local model) keeps every description whole', async () => {
    const { sent, fetch } = pretend();
    const before = process.env.GOLAAM_LOCAL_ALL_TOOLS;
    process.env.GOLAAM_LOCAL_ALL_TOOLS = '1';
    try {
      const model = createOllama({ baseURL: 'http://127.0.0.1:9/api', fetch }).languageModel('qwen2.5:7b');
      await read((await model.doStream({ prompt, tools })).stream);
    } finally {
      if (before === undefined) delete process.env.GOLAAM_LOCAL_ALL_TOOLS; else process.env.GOLAAM_LOCAL_ALL_TOOLS = before;
    }
    expect(sent[0].tools[0].function.description).toBe(manual);
  });

  // Found 2026-11-10 while measuring: Golaam Next sent no keep_alive, so Ollama unloaded the model after its
  // default 5 minutes and the next message paid the load again (17 to 46 s on the user's laptop). The old
  // Golaam asked for 30 minutes (its ollama.ts, OLLAMA_KEEP_ALIVE): "the next turn after a coffee break
  // re-pays the model-load + prompt-eval cost".
  test('how long Ollama keeps the model loaded: 30 minutes, or OLLAMA_KEEP_ALIVE (a whole number as a number)', () => {
    expect(keepAliveFor({})).toBe('30m');
    expect(keepAliveFor({ OLLAMA_KEEP_ALIVE: '1h' })).toBe('1h');
    // Ollama reads a bare number as seconds only when it is a JSON number ("-1": forever, "0": unload at once).
    expect(keepAliveFor({ OLLAMA_KEEP_ALIVE: '-1' })).toBe(-1);
    expect(keepAliveFor({ OLLAMA_KEEP_ALIVE: ' 0 ' })).toBe(0);
    expect(keepAliveFor({ OLLAMA_KEEP_ALIVE: '' })).toBe('30m');
  });

  test('every chat request asks Ollama to keep the model loaded', async () => {
    const { sent, fetch } = pretend();
    const model = createOllama({ baseURL: 'http://127.0.0.1:9/api', fetch }).languageModel('qwen2.5:7b');
    await read((await model.doStream({ prompt, tools })).stream);
    await model.doGenerate({ prompt });
    expect(sent.map(body => body.keep_alive)).toEqual(['30m', '30m']);
    // Nothing else of the request is disturbed.
    expect(sent[0].model).toBe('qwen2.5:7b');
    expect(sent[0].messages.at(-1).role).toBe('user');
    expect(sent[0].stream).toBe(true);
  });

  test('every other model is Ollama\'s own, as before', () => {
    const provider = createOllama({ baseURL: 'http://127.0.0.1:9/api' })
    const model = provider.languageModel('qwen2.5:7b')
    expect(model.modelId).toBe('qwen2.5:7b')
    expect(String(model.provider)).toMatch(/ollama/)
    expect(provider('qwen2.5:7b').modelId).toBe('qwen2.5:7b')
    expect(typeof provider.chat).toBe('function')
  })
})
