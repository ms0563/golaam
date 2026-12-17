// ─────────────────────────────────────────────────────────────────────────────
// The computer's own "choose a folder" window, opened for the page.
// ─────────────────────────────────────────────────────────────────────────────
// A web page can let someone pick files (the attachment button does), but it
// is never told where a folder is on disk: the browser hands over a name and
// contents, not C:\Users\…\Documents. A workspace IS a place on disk, so the
// page cannot pick one by itself. Golaam's server, though, runs on this same
// computer as the person using it, so it opens the ordinary system window —
// Explorer's Select Folder on Windows, Finder's on a Mac, zenity or kdialog on
// Linux — and hands back the path that was chosen.
//
// Resolves to one of:
//   { path }                   chosen
//   { cancelled: true }        the window was closed without choosing
//   { unavailable: reason }    no such window here; the page offers to paste a path
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process';

const TITLE = 'Choose a folder for Golaam to work in';

// Windows: the Explorer-style picker (IFileOpenDialog with FOS_PICKFOLDERS),
// not the old folder tree, whose look nobody recognises. Owned by a hidden
// topmost window so it opens in front of the browser rather than behind it.
//
// Kept warm: starting PowerShell and compiling this took 2.5–3 s before the
// window appeared, on every click. The script now compiles once, says READY,
// and then opens a window each time it reads "pick", answering on one line.
// The page asks for it to be warmed as the "Working in" menu opens, so by
// the time "Choose a folder…" is clicked it is waiting.
const WINDOWS_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class GolaamFolderPicker {
  [ComImport, Guid("DC1C5A9C-E88A-4dde-A5A1-60F82A20AEF7")] class FileOpenDialog {}
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IShellItem {
    void BindToHandler(); void GetParent();
    void GetDisplayName(uint sigdn, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetAttributes(); void Compare();
  }
  [ComImport, Guid("42f85136-db7e-439c-85f1-e4075d135fc8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IFileOpenDialog {
    [PreserveSig] int Show(IntPtr owner);
    void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
    void SetOptions(uint fos); void GetOptions(out uint fos);
    void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
    void SetFileName(); void GetFileName();
    void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
    void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string label);
    void SetFileNameLabel(); void GetResult(out IShellItem item);
  }
  public static string Pick(IntPtr owner, string title) {
    var dialog = (IFileOpenDialog)new FileOpenDialog();
    uint options; dialog.GetOptions(out options);
    dialog.SetOptions(options | 0x20 | 0x40 | 0x8);   // pick folders, file-system only, keep cwd
    dialog.SetTitle(title);
    dialog.SetOkButtonLabel("Work here");
    int hr = dialog.Show(owner);
    if (hr == unchecked((int)0x800704C7)) return null;   // cancelled
    if (hr != 0) Marshal.ThrowExceptionForHR(hr);
    IShellItem item; dialog.GetResult(out item);
    string path; item.GetDisplayName(0x80058000, out path);   // SIGDN_FILESYSPATH
    return path;
  }
}
'@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[Console]::Out.WriteLine('READY')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line -ne 'pick') { continue }
  $owner = New-Object System.Windows.Forms.Form
  $owner.TopMost = $true; $owner.ShowInTaskbar = $false; $owner.Opacity = 0
  $owner.StartPosition = 'CenterScreen'; $owner.Size = New-Object System.Drawing.Size(1, 1)
  $owner.Show(); $owner.Activate()
  try {
    $picked = [GolaamFolderPicker]::Pick($owner.Handle, $env:GOLAAM_PICK_TITLE)
    if ($picked) { [Console]::Out.WriteLine('PICKED:' + $picked) } else { [Console]::Out.WriteLine('CANCELLED') }
  } catch {
    [Console]::Out.WriteLine('ERROR:' + ($_.Exception.Message -replace '\s+', ' '))
  } finally { $owner.Close(); $owner.Dispose() }
}
`;

const WINDOWS_ARGS = ['-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', WINDOWS_SCRIPT];

/**
 * One PowerShell, started ahead of the click and kept for a while after it.
 * Idle for idleMs, it is let go: a process kept for a menu opened once a week
 * would be a process for nothing.
 */
export function createWindowsSession({ spawnImpl = spawn, idleMs = 10 * 60_000 } = {}) {
  let child = null;
  let ready = null;
  let waiting = null;   // the answer the current "pick" is waiting for
  let idle = null;

  function letGo() {
    clearTimeout(idle);
    idle = setTimeout(() => child?.stdin.end(), idleMs);
    idle.unref?.();
  }

  function warm() {
    if (ready) return ready;
    ready = new Promise((resolve, reject) => {
      try {
        child = spawnImpl('powershell.exe', WINDOWS_ARGS, {
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, GOLAAM_PICK_TITLE: TITLE },
          windowsHide: true,
        });
      } catch (error) {
        reject(error);
        return;
      }
      let buffered = '';
      let err = '';
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', chunk => {
        buffered += chunk;
        let at;
        while ((at = buffered.indexOf('\n')) >= 0) {
          const line = buffered.slice(0, at).trim();
          buffered = buffered.slice(at + 1);
          if (line === 'READY') { resolve(); letGo(); continue; }
          const answer = waiting;
          waiting = null;
          letGo();
          if (!answer) continue;
          if (line.startsWith('PICKED:')) answer({ path: line.slice('PICKED:'.length).trim() });
          else if (line === 'CANCELLED') answer({ cancelled: true });
          else answer({ unavailable: line.replace(/^ERROR:/, '').slice(0, 300) || 'The folder window did not open.' });
        }
      });
      child.stderr.on('data', d => (err += d));
      const gone = error => {
        const why = (error?.message || err.trim().split('\n').pop() || 'The folder window closed unexpectedly.').slice(0, 300);
        reject(Object.assign(new Error(why), { code: error?.code }));
        waiting?.({ unavailable: why });
        waiting = null;
        child = null;
        ready = null;
        clearTimeout(idle);
      };
      child.on('error', gone);
      child.on('close', () => gone());
    });
    ready.catch(() => {});
    return ready;
  }

  async function pick() {
    try {
      await warm();
    } catch (error) {
      return error.code === 'ENOENT' ? { missing: true } : { unavailable: error.message };
    }
    clearTimeout(idle);
    return new Promise(resolve => {
      waiting = resolve;
      child.stdin.write('pick\n');
    });
  }

  return { warm, pick };
}

/** How each system opens its folder window: [command, args, how to read the answer]. */
function commandsFor(platform) {
  if (platform === 'win32') {
    return [['powershell.exe', WINDOWS_ARGS, 'windows']];
  }
  if (platform === 'darwin') {
    // "User canceled" is error -128, on stderr with a non-zero exit.
    return [['osascript', ['-e', `POSIX path of (choose folder with prompt "${TITLE}")`], 'plain']];
  }
  return [
    ['zenity', ['--file-selection', '--directory', `--title=${TITLE}`], 'plain'],
    ['kdialog', ['--getexistingdirectory', '.', '--title', TITLE], 'plain'],
  ];
}

function run([command, args]) {
  return new Promise(resolve => {
    let child;
    try {
      child = spawn(command, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, GOLAAM_PICK_TITLE: TITLE },
      });
    } catch {
      resolve({ missing: true });
      return;
    }
    let out = '';
    let err = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (err += d));
    child.on('error', error => resolve(error.code === 'ENOENT' ? { missing: true } : { unavailable: error.message }));
    child.on('close', code => {
      const text = out.trim();
      if (code === 0 && text) resolve({ path: text.replace(/[\\/]+$/, '') || text });
      // zenity and kdialog exit 1 on Cancel; osascript says "User canceled".
      else if (code === 1 || /-128|cancel/i.test(err)) resolve({ cancelled: true });
      else resolve({ unavailable: err.trim().slice(0, 300) || 'The folder window did not open.' });
    });
  });
}

/**
 * One folder window at a time: a second click while one is open would stack
 * windows the person then has to close one by one.
 */
export function createFolderPicker({ platform = process.platform, runCommand, windowsSession } = {}) {
  // Windows keeps its PowerShell warm; elsewhere each window is its own
  // short command, quick to start already. A runCommand given (tests) is used
  // for every system, the window stood in for.
  const session = !runCommand && platform === 'win32' ? (windowsSession ?? createWindowsSession()) : null;
  const runOne = runCommand ?? (command => (command[2] === 'windows' ? session.pick() : run(command)));
  let open = null;
  function pickFolder() {
    if (open) return Promise.resolve({ busy: true });
    open = (async () => {
      for (const command of commandsFor(platform)) {
        const result = await runOne(command);
        if (!result.missing) return result;
      }
      return { unavailable: 'This computer has no folder window Golaam can open.' };
    })().finally(() => { open = null; });
    return open;
  }
  /** Get the window ready before it is asked for. Harmless where there is nothing to warm. */
  pickFolder.prewarm = () => { session?.warm().catch(() => {}); };
  return pickFolder;
}
