// ─────────────────────────────────────────────────────────────────────────────
// The app's program: Electron's own, starting Golaam by itself (Windows; step 9)
// ─────────────────────────────────────────────────────────────────────────────
// The program starts Golaam by itself (dist/resources/app, which Electron runs
// when it is started with nothing else), named as the installer's own Start
// entry ("Golaam", or "Golaam Next" beside an old Golaam): the installer's
// shortcut is the bare program.
//
// It is NOT edited. From 2026-11-05 Golaam set its name and orb inside
// electron.exe (rcedit), because Windows showed "Electron" in Start. An edited
// program exists only on that one PC, so Windows' Smart App Control blocked it
// ("could not verify its publisher", the user's PC, 2026-11-10); Electron's own
// file is one Microsoft knows. A program edited before is put back to
// Electron's own here (deleted, then fetched again by Electron's install.js,
// which checks the download). The name Start shows now comes from Golaam's own
// Start entry (start-entry.cjs, rules.cjs startEntryPlan). Signing (the launch piece)
// is what lets a program carry Golaam's name again.
//
// Run by the installers and /update-golaam (INSTALLED_PLACES' `after`) once
// Electron is fetched; nothing to do elsewhere.
//
//   bun brand.cjs [name]     (no name: the one given before, else "Golaam")
// ─────────────────────────────────────────────────────────────────────────────
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

/** The name: given, else the one dist/resources/app already has, else "Golaam". */
function nameFor(given, appDir, read = file => fs.readFileSync(file, 'utf8')) {
  if (given && given.trim()) return given.trim();
  try { return JSON.parse(read(path.join(appDir, 'package.json'))).productName || 'Golaam'; } catch { return 'Golaam'; }
}

/** What dist/resources/app holds: the name, and an index.js that starts this checkout's main.cjs. */
function appFiles(name, main) {
  return {
    'package.json': `${JSON.stringify({ name: 'golaam', productName: name, main: 'index.js' }, null, 2)}\n`,
    'index.js': `require(${JSON.stringify(main)});\n`,
  };
}

/** The product name inside a Windows program ("Electron" in Electron's own; Golaam's name in one it edited). */
function productNameOf(exe) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-Item -LiteralPath $env:GOLAAM_EXE).VersionInfo.ProductName'], {
    env: { ...process.env, GOLAAM_EXE: exe }, encoding: 'utf8', windowsHide: true, timeout: 30_000,
  }).trim();
}

/** Electron's own install.js: fetches the program when it is missing (from its cache when it has it). */
function refetchElectron(exe) {
  execFileSync(process.execPath, [path.join(path.dirname(exe), '..', 'install.js')], { stdio: 'inherit', windowsHide: true, timeout: 600_000 });
}

/**
 * Puts back Electron's own program where Golaam had edited it, and writes `appDir` (the program starts Golaam by
 * itself); says what happened in a line. A program in use (Golaam open) is left for next time.
 */
async function brand({ exe, appDir, main, name = 'Golaam', platform = process.platform, exists = fs.existsSync, write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }, productName = productNameOf, remove = file => fs.rmSync(file), refetch = refetchElectron }) {
  if (platform !== 'win32') return { done: false, line: '' };
  if (!exists(exe)) return { done: false, line: 'app       Electron is not fetched yet: nothing to set up' };
  let putBack = false;
  let edited = false;
  try { edited = productName(exe) !== 'Electron'; } catch { /* unread: left as it is */ }
  if (edited) {
    try {
      remove(exe);
    } catch (error) {
      const busy = /EBUSY|EPERM|being used|access is denied/i.test(`${error?.code ?? ''} ${error?.message ?? error}`);
      return { done: false, line: busy
        ? "app       Golaam is open, so its program could not be put back to Electron's own now: quit Golaam (tray, Quit) and run the installer again"
        : `app       its program could not be put back to Electron's own: ${String(error?.message ?? error).split('\n')[0]}` };
    }
    try {
      refetch(exe);
    } catch (error) {
      return { done: false, line: `app       Electron's own program could not be fetched again (${String(error?.message ?? error).split('\n')[0]}): run the installer again to try once more` };
    }
    putBack = true;
  }
  for (const [file, text] of Object.entries(appFiles(name, main))) write(path.join(appDir, file), text);
  const says = `starts Golaam by itself, as ${name}`;
  return { done: true, line: putBack ? `app       Electron's own program put back (an edited one is blocked by Smart App Control); ${says}` : `app       ${says}` };
}

module.exports = { brand, nameFor, appFiles };

if (require.main === module) {
  const dist = path.join(__dirname, 'node_modules', 'electron', 'dist');
  const appDir = path.join(dist, 'resources', 'app');
  brand({ exe: path.join(dist, 'electron.exe'), appDir, main: path.join(__dirname, 'main.cjs'), name: nameFor(process.argv[2], appDir) })
    .then(({ line }) => { if (line) console.log(line); });
}
