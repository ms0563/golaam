// Ported from miuuyy/codex-chatgpt-web@e32d398 (MIT): src/turndown-plugin-gfm.d.ts. See ../UPSTREAM.md.
declare module "turndown-plugin-gfm" {
  import TurndownService = require("turndown");

  export const gfm: TurndownService.Plugin;
}
