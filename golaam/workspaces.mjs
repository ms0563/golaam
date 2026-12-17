// ─────────────────────────────────────────────────────────────────────────────
// The sectors' workspaces in golaam-next's home
// ─────────────────────────────────────────────────────────────────────────────
// Studio's and Job search's work lives in these folders of golaam-next's home
// (src/skills/bundled/studio.ts, jobSearch.ts). Working there takes no "files
// outside this folder" question: on OpenCode (web-ui/routes/opencode.mjs,
// golaamPlugins) and for Claude on the plan (providers/claude-plan, its
// additional directories). Only these folders: never the rest of the home,
// which holds the keys. What a step may do there still follows the chat's mode.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';

// And the files the user attached on the Next page (web-ui/server.js ATTACH_DIR):
// the model is told to read them, so reading them asks nothing more (2026-10-09).
export const WORKSPACE_FOLDERS = ['studio', 'job-search', 'attachments'];

/** The workspaces' full paths in a home. */
export function workspaceDirs(home) {
  return home ? WORKSPACE_FOLDERS.map(folder => path.join(home, folder)) : [];
}
