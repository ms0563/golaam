// The Golaam app in the tray (Windows) or the menu bar (Mac): board "App browser panel", 8a and 8b;
// decision 0003. What its menu says and does, and the dot on its orb, kept apart from Electron so
// they can be tested. main.cjs builds the real tray from these.

/**
 * The menu, top to bottom (board 8a): who and how it is ("Golaam" and the activity pill's own words,
 * activity.mjs summaryParts), Open Golaam, Golaam's chat (a dot while something new waits there),
 * Activity, Start with the computer (Settings › Background › "With the computer": the same switch),
 * Quit Golaam. Each item names its action; main.cjs does it.
 */
function trayMenu({ summary = [], unseen = false, withComputer = false, platform = process.platform } = {}) {
  const status = summary.length ? summary.join(' · ') : 'Nothing going';
  const atStart = platform === 'darwin' ? 'Start at login' : 'Start with the computer';
  return [
    { label: 'Golaam', enabled: false },
    { label: status, enabled: false },
    { type: 'separator' },
    { label: 'Open Golaam', action: 'open' },
    { label: unseen ? 'Golaam’s chat  ●' : 'Golaam’s chat', action: 'chat' },
    { label: 'Activity', action: 'activity' },
    { type: 'separator' },
    { label: atStart, type: 'checkbox', checked: withComputer, action: 'with-computer' },
    { type: 'separator' },
    { label: 'Quit Golaam', action: 'quit' },
  ];
}

/** Whether the orb wears its dot (board 8a): something needs you, or something new waits in Golaam's chat. */
function needsDot({ needsYou = 0, unseen = false } = {}) {
  return needsYou > 0 || unseen;
}

/**
 * The dot painted on the orb's top right, in Golaam's accent, with a ring of nothing around it so it
 * reads on any taskbar (board 8a). `bitmap`: the orb's pixels, BGRA as Electron's toBitmap gives them on
 * Windows and RGBA elsewhere (`order`); a new buffer, the orb's left as it was.
 */
function paintDot(bitmap, size, { order = 'bgra' } = {}) {
  const out = Buffer.from(bitmap);
  const r = size * 0.22, ring = size * 0.07;
  const cx = size - r - ring, cy = r + ring;
  const accent = { r: 0xc9, g: 0x7a, b: 0x3a };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r + ring) continue;
      const i = (y * size + x) * 4;
      // The ring: nothing at all (Electron's pixels are premultiplied: no colour where there is no alpha).
      if (d > r) { out[i] = 0; out[i + 1] = 0; out[i + 2] = 0; out[i + 3] = 0; continue; }
      const [c0, c2] = order === 'bgra' ? [accent.b, accent.r] : [accent.r, accent.b];
      out[i] = c0; out[i + 1] = accent.g; out[i + 2] = c2; out[i + 3] = 255;
    }
  }
  return out;
}

module.exports = { trayMenu, needsDot, paintDot };
