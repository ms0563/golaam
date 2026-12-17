// ─────────────────────────────────────────────────────────────────────────────
// Opening a file in the computer's own program, or showing it in its folder
// ─────────────────────────────────────────────────────────────────────────────
// One way for every place that offers it: a file a task made (activity-cli.mjs,
// board 13) and a file a chat touched (routes/chat-files.mjs, board "Batch 2,
// drawn", E). The caller decides WHICH files may be opened (each keeps its own
// allow-list); this decides HOW, and that Open hands over documents and media,
// never a program. Plain Node, so the Bun CLI and the server both use it.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';
import { execFile } from 'node:child_process';

export const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.csv', '.json', '.log', '.html', '.css', '.js', '.mjs', '.ts', '.tsx', '.py', '.yml', '.yaml', '.xml', '.ini', '.toml', '.sh', '.ps1', '.bat']);
export const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
// What Open may hand to the computer's own app: documents and media, never a program. Not a script
// (.py: Python's own association runs it), and not what a browser opens and runs script in (.html,
// .svg, .xml) (break-it M2). Those are shown in their folder.
const NEVER_OPEN = ['.sh', '.ps1', '.bat', '.js', '.mjs', '.py', '.html', '.svg', '.xml'];
export const SAFE_OPEN = new Set([...TEXT_EXT, ...IMAGE_EXT, '.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.ppt', '.odt', '.mp3', '.wav', '.mp4', '.mov', '.webm'].filter(e => !NEVER_OPEN.includes(e)));

export const canOpen = file => SAFE_OPEN.has(path.extname(file ?? '').toLowerCase());

export const NOT_A_PROGRAM = 'Golaam opens documents, pictures and media, not programs. Use Show in folder.';

/**
 * Open the file, or (reveal) show it selected in its folder. Resolves when the
 * program has been asked; Explorer exits 1 even when it worked, so only a
 * failure to start counts, and that is not reported either (as before).
 */
export async function openOnComputer(abs, { reveal = false } = {}, run = execFile, platform = process.platform) {
  if (!reveal && !canOpen(abs)) return { ok: false, error: NOT_A_PROGRAM };
  const [command, args] = platform === 'win32'
    ? ['explorer.exe', [reveal ? `/select,${abs}` : abs]]
    : platform === 'darwin' ? ['open', reveal ? ['-R', abs] : [abs]] : ['xdg-open', [reveal ? path.dirname(abs) : abs]];
  // execFile, never a shell: the path may hold spaces and would split.
  await new Promise(resolve => { const child = run(command, args, () => resolve()); child?.on?.('error', () => resolve()); });
  return { ok: true };
}
