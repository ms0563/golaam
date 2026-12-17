// ─────────────────────────────────────────────────────────────────────────────
// Local models through Ollama's own door (break-it M16, 2026-11-05)
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode loads this file by its `file://` path from Golaam's OpenCode config
// (web-ui/routes/ollama.mjs ollamaConfig), as it loads Claude on the plan's.
// Ollama's OpenAI-style door (/v1) cannot be given a memory size (measured
// 2026-11-05: num_ctx in the body, either place, left the model at 4,096), so
// Golaam's instructions were cut; its own door (/api/chat) takes one per
// request, as the old Golaam's src/services/api/ollama.ts did. The memory size,
// thinking and tools are set per model in the config; this builds the provider
// (ollama-ai-provider-v2, Apache-2.0, the release for OpenCode's AI SDK 6).
//
// A chat model is sent each tool's opening, not its manual (shortToolWords
// below), as the old Golaam's local models were.
//
// One model is Golaam's own: TITLES_MODEL names a chat from the user's first
// line, on this computer (../titles.mjs). Without it OpenCode asked the chat
// model for a title, and that request reached Ollama before the question:
// Ollama does one thing at a time, so the answer waited behind the title.
// ─────────────────────────────────────────────────────────────────────────────
import { createOllama as createPackageOllama } from 'ollama-ai-provider-v2';
import { TITLES_MODEL, titlesModel } from '../titles.mjs';

/** The most of a tool's description a small local model is sent (characters). */
export const TOOL_WORDS_MAX = 600;

/**
 * A tool's description for a small local model: its opening. OpenCode's descriptions are manuals written for
 * large models (the shell tool's: 4,700 characters); 8 tools were 15.9 of the 21.9 KB a local model had to
 * read before its first word (measured 2026-11-10). As the old Golaam did (its ollama.ts shortenForOllama):
 * the first paragraph says what the tool does, the rest is guidance a small model does not follow. Here:
 * the first paragraph; when that is long, its whole lines while they fit; one endless line gives its first
 * sentence, or is cut and says so. Parameters are never touched: a call must stay valid.
 */
export function shortToolWords(description, max = TOOL_WORDS_MAX) {
  const first = String(description ?? '').split(/\n\s*\n/)[0].trim();
  if (first.length <= max) return first;
  const lines = first.split('\n');
  let kept = '';
  for (const line of lines) {
    const next = kept ? `${kept}\n${line}` : line;
    if (next.length > max) break;
    kept = next;
  }
  if (kept) return kept.trimEnd();
  const sentence = lines[0].match(/^.*?[.!?](?=\s|$)/)?.[0];
  return sentence && sentence.length <= max ? sentence : `${lines[0].slice(0, max - 1)}…`;
}

/** The tools of one request with their openings only; a tool that is not a function, or has no words, as it is. */
export function shortTools(tools) {
  if (!Array.isArray(tools)) return tools;
  return tools.map(tool => (tool?.type === 'function' && typeof tool.description === 'string' ? { ...tool, description: shortToolWords(tool.description) } : tool));
}

/**
 * How long Ollama keeps the model loaded after an answer. Its own default is 5 minutes: after a short
 * break the next message loaded the model again (17 to 46 s measured on the user's laptop, 2026-11-10). The
 * old Golaam asked for 30 minutes (its ollama.ts); OLLAMA_KEEP_ALIVE, the old name, overrides: "1h", or a
 * whole number of seconds (-1 forever, 0 unload at once), which Ollama takes only as a JSON number.
 */
export function keepAliveFor(env = process.env) {
  const raw = String(env.OLLAMA_KEEP_ALIVE ?? '').trim() || '30m';
  return /^-?\d+$/.test(raw) ? Number(raw) : raw;
}

/** The package's fetch, with keep_alive added to each chat request (the package has no setting for it). */
function staying(inner) {
  return (input, init) => {
    const url = String(input?.url ?? input);
    if (!/\/api\/chat(\?|$)/.test(url) || typeof init?.body !== 'string') return inner(input, init);
    try {
      const body = JSON.parse(init.body);
      if (body && typeof body === 'object' && body.keep_alive === undefined) return inner(input, { ...init, body: JSON.stringify({ ...body, keep_alive: keepAliveFor() }) });
    } catch {
      // Not JSON: sent as it is.
    }
    return inner(input, init);
  };
}

export function createOllama(options) {
  const real = createPackageOllama({ ...options, fetch: staying(options?.fetch ?? globalThis.fetch) });
  const titles = titlesModel('golaam-ollama.titles');
  // A chat model reads each tool's opening only (shortTools), unless GOLAAM_LOCAL_ALL_TOOLS=1 says this
  // computer runs a bigger model (the same switch that gives it every tool and the whole prompt:
  // plugins/identity.mjs isSmallLocal). Read at each call, as the plugin reads it.
  const lean = model => new Proxy(model, {
    get(target, prop) {
      if (prop === 'doStream' || prop === 'doGenerate') {
        return callOptions => target[prop](process.env.GOLAAM_LOCAL_ALL_TOOLS === '1' ? callOptions : { ...callOptions, tools: shortTools(callOptions?.tools) });
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const pick = make => modelId => (modelId === TITLES_MODEL ? titles : lean(make(modelId)));
  // The package's provider is a function with its doors as properties; every door that gives a chat model
  // knows the titles model, everything else (embeddings…) is the package's own.
  const provider = pick(id => real(id));
  Object.assign(provider, real);
  for (const door of ['languageModel', 'chat', 'completion']) {
    if (typeof real[door] === 'function') provider[door] = pick(id => real[door](id));
  }
  return provider;
}
