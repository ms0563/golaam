// ─────────────────────────────────────────────────────────────────────────────
// Windows' Start lists Golaam by its own entry, never as "Electron"
// ─────────────────────────────────────────────────────────────────────────────
// Electron writes a Start entry of its own ("Electron.lnk", named after the
// program) as soon as anything makes its notifications part: a notification
// shown, a page that asks, or only Notification.isSupported(). Start then lists
// Golaam as "Electron", with Electron's logo, and Golaam's own entry not at all.
//
// Until 2026-12-30 it was removed at start and after the first notification
// shown. Golaam asked isSupported() two seconds after each start, so the entry
// was back at once (the user's PC, and the public 0.1). So no moment is guessed
// any more: the folder is watched while Golaam runs, and whatever writes that
// entry, it goes. What goes and what stays: rules.cjs startEntryPlan.
// ─────────────────────────────────────────────────────────────────────────────
const fs = require('node:fs');
const path = require('node:path');
const rules = require('./rules.cjs');

const ELECTRONS = 'electron.lnk';

/**
 * `dir`: Start's folder of this person. `shell`: Electron's (readShortcutLink, writeShortcutLink). keep() tidies now and
 * each time Electron's entry appears (where Windows will not watch the folder: a look `every` so often); stop() ends that, with one last look.
 */
function createStartEntry({ dir, execPath, shell, log = () => {}, wait = 700, tries = 6, every = 30_000, watch = fs.watch }) {
  let watcher = null;
  let timer = null;
  let looks = null;
  // A path in its long form: Windows may keep a folder short (RUNNER~1) in a shortcut (install.ps1 Get-LongPath).
  const long = p => { try { return fs.realpathSync.native(p); } catch { return p; } };

  /** Golaam's own entry gets the app's id and notification number, and Electron's is removed. False: not done, try again. */
  function tidy() {
    let whole = true;
    try {
      const links = fs.readdirSync(dir).filter(f => /\.lnk$/i.test(f)).flatMap(f => {
        const file = path.join(dir, f);
        try {
          const d = shell.readShortcutLink(file);
          return [{ file, target: long(d.target), appUserModelId: d.appUserModelId, toastActivatorClsid: d.toastActivatorClsid }];
        } catch {
          // Electron's, still being written: read again in a moment. Another one that can't be read is not ours.
          if (f.toLowerCase() === ELECTRONS) whole = false;
          return [];
        }
      });
      const plan = rules.startEntryPlan(links, long(execPath));
      for (const file of plan.give) shell.writeShortcutLink(file, 'update', { appUserModelId: rules.APP_ID, toastActivatorClsid: rules.TOAST_CLSID });
      for (const file of plan.remove) fs.rmSync(file, { force: true });
      if (plan.give.length || plan.remove.length) log(`Start: gave ${plan.give.map(f => path.basename(f)).join(', ') || 'none'} Golaam's id; removed ${plan.remove.map(f => path.basename(f)).join(', ') || 'none'}`);
    } catch (error) {
      log(`Start entries not tidied: ${error?.message ?? error}`);
      whole = false;
    }
    return whole;
  }

  function soon(left = tries) {
    clearTimeout(timer);
    timer = setTimeout(() => { if (!tidy() && left > 1) soon(left - 1); }, wait);
    timer.unref?.();
  }

  /** No watching: only whether Electron's entry is there is looked at, so it costs nothing. */
  function lookInstead(why) {
    log(`Start is not watched, looked at now and then: ${why}`);
    watcher?.close();
    watcher = null;
    looks ??= setInterval(() => { if (fs.existsSync(path.join(dir, ELECTRONS))) tidy(); }, every);
    looks.unref?.();
  }

  return {
    tidy,
    keep() {
      if (!tidy()) soon();
      try {
        watcher = watch(dir, (_kind, name) => { if (!name || String(name).toLowerCase() === ELECTRONS) soon(); });
        // An error nobody hears would end the app.
        watcher.on('error', error => lookInstead(error?.message ?? error));
        watcher.unref?.();
      } catch (error) {
        lookInstead(error?.message ?? error);
      }
    },
    stop() {
      clearTimeout(timer);
      clearInterval(looks);
      looks = null;
      watcher?.close();
      watcher = null;
      tidy();
    },
  };
}

module.exports = { createStartEntry };
