// ─────────────────────────────────────────────────────────────────────────────
// A newer Golaam, for a copy installed with the one line on golaam.com
// ─────────────────────────────────────────────────────────────────────────────
// The user, 2026-12-15 (launch day): "everyone should get the update button…
// if there's a major problem… we will just update it". A copy from the one line
// has no git, so /update-golaam could only say "run the line again", and nobody
// was told a newer Golaam was out.
//
// - Each public copy carries golaam/version.json (scripts/release.mjs writes it).
// - Golaam reads the public copy's version.json on GitHub at start and every
//   6 hours: one small file fetched, nothing about the person sent.
// - Update now runs the same one-line installer, from a script outside Golaam's
//   folder: on Windows Golaam closes first (Windows cannot swap a running
//   program's folder) and opens again after; on Mac and Linux the folder is
//   swapped while it runs, then Golaam restarts.
// A git checkout (a builder's) has no version.json or no installer's mark:
// nothing here runs for it, and /update-golaam keeps its git road.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';

/** The public copy's version file (raw, no API: no rate limit, no sign-in). */
export const LATEST_URL = 'https://raw.githubusercontent.com/ms0563/golaam/main/golaam/version.json';
export const CHECK_EVERY_MS = 6 * 60 * 60_000;
export const CHECK_AGAIN_MS = 30 * 60_000;
/** The one-line installer's mark at the top of the copy it made (golaam.com/install.ps1|sh). */
export const INSTALL_MARKER = '.golaam-install';
export const INSTALL_LINE = { win32: 'irm golaam.com/install.ps1 | iex', other: 'curl -fsSL golaam.com/install.sh | sh' };

/** A version file's fields, checked: {version, build, date} or null. */
export function validVersion(v) {
  if (!v || typeof v.build !== 'string' || !/^[0-9a-f]{7,40}$/.test(v.build)) return null;
  return {
    version: /^[\w.-]{1,20}$/.test(String(v.version ?? '')) ? String(v.version) : '',
    build: v.build,
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(v.date ?? '')) ? String(v.date) : '',
  };
}

export function readVersion(repo) {
  try { return validVersion(JSON.parse(fs.readFileSync(path.join(repo, 'golaam', 'version.json'), 'utf8'))); } catch { return null; }
}

export const installedByOneLine = repo => fs.existsSync(path.join(repo, INSTALL_MARKER));

/** Newer: another build, never an older one. */
export function isNewer(current, latest) {
  return Boolean(current && latest && latest.build !== current.build && (latest.date || '') >= (current.date || ''));
}

const psQuote = s => `'${String(s).replace(/'/g, "''")}'`;
const shQuote = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Windows: wait for Golaam to close (its server stops itself; the app follows 20 s later), run the
 * one-line installer, check the new build landed, open Golaam again. Any Golaam program still
 * running from its folder after 60 s is closed (the person pressed Update now).
 */
export function windowsUpdater({ dir, build, serverPid, installer = '', startMenu = '', logs = '' }) {
  const run = installer ? `& powershell.exe -NoProfile -ExecutionPolicy Bypass -File ${psQuote(installer)}` : 'irm https://golaam.com/install.ps1 | iex';
  return [
    "$ErrorActionPreference = 'Continue'",
    // What it did, for anyone asking later why an update stopped (<home>\\logs\\update.log).
    ...(logs ? [`try { Start-Transcript -LiteralPath ${psQuote(path.join(logs, 'update.log'))} -Append | Out-Null } catch { }`] : []),
    "$Host.UI.RawUI.WindowTitle = 'Updating Golaam'",
    `$dir = ${psQuote(dir)}`,
    `$want = ${psQuote(build)}`,
    "Write-Host 'Updating Golaam. Your chats and settings stay where they are.'",
    "Write-Host 'Golaam closes now and opens again when this is done (a few minutes).'",
    "Write-Host ''",
    `for ($i = 0; $i -lt 60 -and (Get-Process -Id ${Number(serverPid) || 0} -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }`,
    "$ours = { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dir + '\\', [StringComparison]::OrdinalIgnoreCase) }) }",
    'for ($i = 0; $i -lt 60 -and (& $ours).Count; $i++) { Start-Sleep -Seconds 1 }',
    '(& $ours) | Stop-Process -Force -ErrorAction SilentlyContinue',
    'Start-Sleep -Seconds 1',
    'for (;;) {',
    `  ${run}`,
    "  $got = try { (Get-Content -LiteralPath (Join-Path $dir 'golaam\\version.json') -Raw | ConvertFrom-Json).build } catch { '' }",
    '  if ($got -eq $want) { break }',
    "  Write-Host ''",
    "  Write-Host 'The update did not finish. Close any Golaam windows and golaam terminals, then press Enter to try again (or close this window).' -ForegroundColor Yellow",
    '  [void][Console]::ReadLine()',
    '}',
    "Write-Host ''",
    "Write-Host 'Golaam is updated. Opening it again...' -ForegroundColor Green",
    `$start = ${startMenu ? psQuote(startMenu) : "Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs'"}`,
    "$lnk = @('Golaam.lnk', 'Golaam Next.lnk') | ForEach-Object { Join-Path $start $_ } | Where-Object { Test-Path -LiteralPath $_ } | Where-Object { (New-Object -ComObject WScript.Shell).CreateShortcut($_).Arguments -like \"*$dir*\" -or (New-Object -ComObject WScript.Shell).CreateShortcut($_).TargetPath -like \"$dir*\" } | Select-Object -First 1",
    "if ($lnk) { Start-Process -FilePath $lnk } else { Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $dir 'golaam\\open-golaam.ps1')) }",
    'Start-Sleep -Seconds 4',
    '',
  ].join('\r\n');
}

/**
 * Mac and Linux: the folder is swapped while Golaam runs; then its server is stopped and the new one
 * started (the app follows it). A failed update leaves the old Golaam running; the log says why.
 */
export function unixUpdater({ dir, build, serverPid, bun, serverArgs = [], installer = '', logs, state = '' }) {
  // The installer is downloaded to a file and run from it. Never `curl … | sh </dev/null`: the redirect
  // replaces the pipe, so sh read an empty script, did nothing and said it worked (2026-12-16, the first
  // Mac's update.log: "Updating Golaam", then at once "did not finish", no installer line between).
  const fetchInstaller = [
    `tmp="$(mktemp "\${TMPDIR:-/tmp}/golaam-install.XXXXXX")" || fail 'could not make a temporary file'`,
    `if command -v curl >/dev/null 2>&1; then curl -fsSL https://golaam.com/install.sh -o "$tmp"; else wget -qO "$tmp" https://golaam.com/install.sh; fi || { rm -f "$tmp"; fail 'could not download the installer from golaam.com (is the internet on?)'; }`,
    `head -n 1 "$tmp" | grep -q '^#!' || { rm -f "$tmp"; fail 'golaam.com did not send the installer'; }`,
    `sh "$tmp" </dev/null; code=$?; rm -f "$tmp"`,
  ];
  const run = installer ? [`sh ${shQuote(installer)} </dev/null; code=$?`] : fetchInstaller;
  return [
    '#!/bin/sh',
    `dir=${shQuote(dir)}`,
    // What the updater is doing, for Golaam's page: "running", or "failed: why" (routes/update.mjs status()).
    `state=${shQuote(state)}`,
    `note() { [ -n "$state" ] && printf '%s\\n' "$1" > "$state"; return 0; }`,
    `fail() { echo "The update did not finish: $1."; note "failed: $1"; exit 1; }`,
    'note running',
    `echo "Updating Golaam $(date)"`,
    ...run,
    `[ "$code" = 0 ] || fail 'the installer stopped (the lines above say why)'`,
    `got="$(sed -n 's/.*"build" *: *"\\([0-9a-f]*\\)".*/\\1/p' "$dir/golaam/version.json" 2>/dev/null | head -n 1)"`,
    `[ "$got" = ${shQuote(build)} ] || fail 'the new version did not land, so Golaam keeps its old one'`,
    `kill -TERM ${Number(serverPid) || 0} 2>/dev/null`,
    `i=0; while kill -0 ${Number(serverPid) || 0} 2>/dev/null && [ $i -lt 40 ]; do sleep 0.5; i=$((i+1)); done`,
    `cd "$dir" && nohup ${shQuote(bun)} ${[path.posix.join('golaam', 'web-ui', 'server.js'), ...serverArgs].map(shQuote).join(' ')} >>${shQuote(path.join(logs, 'golaam.log'))} 2>>${shQuote(path.join(logs, 'golaam-errors.log'))} </dev/null &`,
    'note done',
    `echo 'Golaam is updated and running again.'`,
    '',
  ].join('\n');
}

/** Starts the updater outside Golaam's folder, where the person can see it (Windows) or in the background. */
export function launchUpdater({ platform, home, script, spawn = nodeSpawn, env = process.env }) {
  const folder = path.join(home, 'update');
  fs.mkdirSync(folder, { recursive: true });
  const logs = path.join(home, 'logs');
  fs.mkdirSync(logs, { recursive: true });
  if (platform === 'win32') {
    const file = path.join(folder, 'update-golaam.ps1');
    // With a byte-order mark: Windows PowerShell 5.1 reads a script without one in the old code page.
    fs.writeFileSync(file, '﻿' + script);
    // Windows' own "start": a console window of its own, which the person sees and which outlives Golaam.
    // Not Node's detached: from a Golaam with no console, a detached PowerShell never ran (measured 2026-12-15).
    const child = spawn('cmd.exe', ['/d', '/s', '/c', `start "Updating Golaam" powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${file}"`], { cwd: home, env, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true });
    // Started once "start" has handed the window over (cmd ends at once): only then may Golaam close itself.
    return new Promise(resolve => {
      child.on('error', () => resolve({ ok: false, file }));
      child.on('exit', code => resolve({ ok: code === 0, file }));
      setTimeout(() => resolve({ ok: false, file }), 10_000).unref?.();
    });
  }
  const file = path.join(folder, 'update-golaam.sh');
  fs.writeFileSync(file, script, { mode: 0o755 });
  const out = fs.openSync(path.join(logs, 'update.log'), 'a');
  const child = spawn('sh', [file], { cwd: home, env, detached: true, stdio: ['ignore', out, out] });
  child.unref?.();
  fs.closeSync(out);
  return { ok: true, file };
}

/**
 * status(): {installed, current, latest, available}; start(): the update, once.
 * `source` may be a file (tests, live checks) or an address.
 */
export function createUpdates({
  repo, home, platform = process.platform, env = process.env, now = Date.now, fetchImpl = globalThis.fetch,
  source = env.GOLAAM_UPDATE_FROM || LATEST_URL, launch = launchUpdater, stopSelf = () => {},
  serverPid = process.pid, bun = process.execPath, serverArgs = [], spawn = nodeSpawn,
}) {
  let last = null; // {at, ok, latest}
  let asking = null;
  let started = false;
  let failed = '';
  // Mac and Linux: the updater says here how it is doing (unixUpdater's note), so a failed update is told,
  // not "Updating" for ever (2026-12-16, the first Mac).
  const stateFile = path.join(home, 'update', 'state.txt');
  function updaterFailed() {
    if (!started || platform === 'win32') return '';
    let text = '';
    try { text = fs.readFileSync(stateFile, 'utf8').trim(); } catch { return ''; }
    return text.startsWith('failed:') ? text.slice('failed:'.length).trim() || 'it stopped' : '';
  }

  async function fetchLatest() {
    if (!/^https?:\/\//.test(source)) return validVersion(JSON.parse(fs.readFileSync(source, 'utf8')));
    const res = await fetchImpl(source, { signal: AbortSignal.timeout(8_000), headers: { 'cache-control': 'no-cache' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return validVersion(await res.json());
  }

  async function status({ force = false } = {}) {
    const current = readVersion(repo);
    const installed = Boolean(current) && installedByOneLine(repo);
    if (!installed) return { installed: false, current, latest: null, available: false, updating: false };
    const why = updaterFailed();
    if (why) {
      started = false;
      failed = `The update did not finish: ${why}. This Golaam is unchanged. Press Update now to try again, or run this line in Terminal: ${INSTALL_LINE.other}`;
    }
    const fresh = last && now() - last.at < (last.ok ? CHECK_EVERY_MS : CHECK_AGAIN_MS);
    if (force || !fresh) {
      asking ??= fetchLatest()
        .then(latest => { last = { at: now(), ok: Boolean(latest), latest }; })
        .catch(() => { last = { at: now(), ok: false, latest: last?.latest ?? null }; })
        .finally(() => { asking = null; });
      await asking;
    }
    const latest = last?.latest ?? null;
    return { installed, current, latest, available: isNewer(current, latest), updating: started, closes: platform === 'win32', ...(failed && !started ? { failed } : {}) };
  }

  async function start() {
    const line = platform === 'win32' ? INSTALL_LINE.win32 : INSTALL_LINE.other;
    const state = await status({ force: true });
    if (!state.installed) return { ok: false, text: `This copy of Golaam was not installed with the one line on golaam.com. To update it, run that line in a terminal:\n\n  ${line}` };
    if (started) return { ok: true, started: true, text: 'Golaam is updating.' };
    if (!state.available) return { ok: false, text: state.latest ? 'This is the newest Golaam.' : 'Golaam could not reach GitHub to check for a newer version. Check your internet, then try again.' };
    const dir = repo;
    const installer = env.GOLAAM_UPDATE_INSTALLER || '';
    const script = platform === 'win32'
      ? windowsUpdater({ dir, build: state.latest.build, serverPid, installer, startMenu: env.GOLAAM_NEXT_INSTALL_STARTMENU || '', logs: path.join(home, 'logs') })
      : unixUpdater({ dir, build: state.latest.build, serverPid, bun, serverArgs, installer, logs: path.join(home, 'logs'), state: stateFile });
    if (platform !== 'win32') {
      fs.mkdirSync(path.dirname(stateFile), { recursive: true });
      fs.writeFileSync(stateFile, 'running\n');
    }
    const launched = await launch({ platform, home, script, spawn, env });
    // The updater did not start: Golaam stays open, and says how to update by hand.
    if (launched && launched.ok === false) return { ok: false, text: `Golaam could not start its updater. To update, close Golaam and run this line in PowerShell:\n\n  ${line}` };
    started = true;
    failed = '';
    // Windows cannot swap the folder of a running program: Golaam closes, the updater opens it again.
    if (platform === 'win32') setTimeout(() => stopSelf('updating'), 1_500).unref?.();
    return {
      ok: true, started: true, closes: platform === 'win32',
      text: platform === 'win32'
        ? 'Updating Golaam: it closes now and opens again in a few minutes. Your chats and settings stay.'
        : 'Updating Golaam in the background: it restarts by itself in a few minutes. Your chats and settings stay.',
    };
  }

  /** /update-golaam on a copy from the one line: what is new, and with --yes the update. */
  async function commandText(args) {
    if (/(^|\s)(--yes|-y|yes)(\s|$)/i.test(String(args ?? ''))) return start();
    const state = await status({ force: true });
    const when = v => [v?.version && `Golaam ${v.version}`, v?.date && `made ${v.date}`].filter(Boolean).join(', ');
    if (state.available) {
      return { ok: true, text: [...(state.failed ? [state.failed, ''] : []), `A newer Golaam is out (${when(state.latest)}; you have ${when(state.current) || 'an older one'}).`, '', 'To install it, type:', '', '  /update-golaam --yes', '', platform === 'win32' ? 'Golaam closes, updates (a few minutes) and opens again. Your chats and settings stay.' : 'Golaam updates and restarts by itself (a few minutes). Your chats and settings stay.', '', 'Nothing has been changed yet.'].join('\n') };
    }
    if (!state.latest) return { ok: false, text: 'Golaam could not reach GitHub to check for a newer version. Check your internet, then try again.' };
    return { ok: true, text: `This is the newest Golaam (${when(state.current)}).` };
  }

  return { status, start, commandText, installed: () => Boolean(readVersion(repo)) && installedByOneLine(repo) };
}

/** GET /api/update: {installed, current, latest, available}; POST /api/update: the update. */
export function createUpdateRoutes({ updates }) {
  const send = (res, status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
  async function handle(req, res, url) {
    if (url.pathname !== '/api/update') return false;
    if (req.method === 'GET') { send(res, 200, { ok: true, ...(await updates.status({ force: url.searchParams.get('force') === '1' })) }); return true; }
    if (req.method === 'POST') { const r = await updates.start(); send(res, r.ok ? 200 : 409, r); return true; }
    return false;
  }
  return { handle };
}
