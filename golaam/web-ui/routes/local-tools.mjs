// ─────────────────────────────────────────────────────────────────────────────
// Small local models get a short list of tools (the old Golaam's rule)
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam (src/services/api/ollama.ts OLLAMA_DEFAULT_TOOL_WHITELIST):
// small local models given the whole tool surface make confused calls (it saw
// {"name":"Skill","input":{"skill":"define"}} for ordinary chat), so a local
// model is offered the six file and shell tools, plus the one-string tools it
// handles well when they are there (search, pictures, video, speech, memory,
// Delegate; play_picks, Play's picks, when an add-on lists). A plugin named with @ in the message is offered too, for that
// message (the old utils/mcpMentions.ts). GOLAAM_LOCAL_ALL_TOOLS=1 (the old
// OLLAMA_ALL_TOOLS) lifts it for a bigger, agent-tuned local model.
//
// golaam-next does it with the deny rules a bot's switches use (routes/
// opencode-modes.mjs denyRules): every tool OpenCode lists that is not on the
// list, and every plugin (MCP server) not named, is denied with "*", which
// OpenCode hides from the model. Pure: tested in local-tools.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

/** The old whitelist (Bash, Read, Write, Edit, Glob, Grep as OpenCode names them) and its extras. */
export const LOCAL_TOOLS = ['bash', 'read', 'write', 'edit', 'glob', 'grep', 'SerperSearch', 'ExaSearch', 'MakePicture', 'MakeVideo', 'MakeSpeech', 'Listen', 'memory', 'Delegate', 'play_picks'];

/** OpenCode's MCP name cleaning (packages/opencode/src/mcp/catalog.ts sanitize): a tool is `<server>_<tool>`. */
export const sanitize = value => String(value).replace(/[^a-zA-Z0-9_-]/g, '_');

/** The plugins (MCP servers) the message names with @. */
export function mentionedServers(message, servers) {
  const named = new Set([...String(message ?? '').matchAll(/(?:^|\s)@([A-Za-z0-9_.-]+)/g)].map(m => sanitize(m[1]).toLowerCase()));
  return servers.filter(s => named.has(sanitize(s).toLowerCase()));
}

/**
 * What a local model may not use for this message: {tools: [...]}, in the
 * shape of a bot's switches. `toolIds`: OpenCode's tools (GET
 * /experimental/tool/ids); `servers`: the plugins' names.
 */
export function localDeny({ toolIds = [], servers = [], message = '' }) {
  const allowedServers = new Set(mentionedServers(message, servers).map(s => `${sanitize(s)}_`));
  const isMentionedTool = id => [...allowedServers].some(prefix => id.startsWith(prefix));
  const tools = toolIds.filter(id => !LOCAL_TOOLS.includes(id) && !isMentionedTool(id));
  for (const s of servers) if (!allowedServers.has(`${sanitize(s)}_`)) tools.push(`${sanitize(s)}_*`);
  return { tools: [...new Set(tools)], skills: [] };
}

/** A bot's switches and a local model's list, together. */
export function mergeDeny(a, b) {
  if (!b) return a;
  return { tools: [...new Set([...(a?.tools ?? []), ...(b.tools ?? [])])], skills: [...new Set([...(a?.skills ?? []), ...(b.skills ?? [])])] };
}
