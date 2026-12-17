# The Golaam terminal (board "the Golaam terminal"): `golaam` (or `golaam-next`).
#
# The terminal is OpenCode's own (packages/tui), dressed as Golaam by Golaam's
# files (golaam/terminal: its settings, colours and plugin), and attached to the
# SAME engine as the page, so both share chats, models, memory and tools.
# 1. A Golaam running? If not, start one in the background (golaam-common.ps1).
# 2. Wait for its engine's address and password in <home>\web-server.json.
# 3. Attach the terminal here, in this folder, with Golaam's own settings and
#    Golaam's own folders for its state (never OpenCode's or anyone else's).
#
#   -c / --continue     carry on the last chat
#   -s / --session ID   carry on that chat
#   -DryRun             say what would run, run nothing (tests)
param([switch]$DryRun, [Alias('c')][switch]$Continue, [Alias('s')][string]$Session)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'golaam-common.ps1')

$running = Read-Running
if (-not $running) {
  if ($DryRun) { Write-Output 'START golaam in the background'; exit 0 }
  Write-Host 'Starting Golaam in the background...'
  $running = Start-GolaamHidden
  if (-not $running) { Write-Error "Golaam did not start within 90 seconds. What it said is in $LogsDir"; exit 1 }
}
# The engine starts just after Golaam. The first time on a new home it is compiled and fetches its model
# catalogue: 2 min 37 s measured (2026-12-14; 11 s after that), so up to 10 minutes here, not 2.
for ($i = 0; $i -lt 1200 -and -not $running.engine; $i++) {
  if ($i -eq 4) { Write-Host "Waiting for Golaam's engine... (its first start after installing can take a few minutes)" }
  Start-Sleep -Milliseconds 500
  $running = Read-Running
  if (-not $running) { break }
}
if (-not $running -or -not $running.engine) { Write-Error "Golaam's engine did not start. What it said is in $LogsDir"; exit 1 }

$repo = Split-Path -Parent $GolaamDir
$attach = @('run', '--cwd', (Join-Path $repo 'packages\opencode'), 'src/index.ts', 'attach', $running.engine.url, '--dir', (Get-Location).Path)
if ($Continue) { $attach += '--continue' }
if ($Session) { $attach += @('--session', $Session) }

if ($DryRun) { Write-Output ("ATTACH " + (($attach | Where-Object { $_ }) -join ' ')); exit 0 }

# Golaam's own settings for the terminal, and Golaam's own folders for what it keeps.
$oc = Join-Path $HomeDir 'opencode'
# The terminal finds colour themes in its settings folder's themes\: Golaam's skins go there
# (terminal\skins, made by terminal\make-skins.ts). Gold until you pick another (ctrl+x t or
# /skin, remembered); Golaam's first in the list, by name, then the others; "opencode" left out.
$themes = Join-Path $oc 'config\opencode\themes'
New-Item -ItemType Directory -Force $themes | Out-Null
$skins = Join-Path $GolaamDir 'terminal\skins'
Get-ChildItem -LiteralPath $skins -Filter '*.json' | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $themes $_.Name) -Force }
$env:OPENCODE_DEFAULT_THEME = 'golaam'
$env:OPENCODE_THEME_LIST = ([IO.File]::ReadAllText((Join-Path $skins 'list.txt'))).Trim()
$env:OPENCODE_THEME_HIDE = 'opencode'
$env:OPENCODE_TUI_CONFIG = Join-Path $GolaamDir 'terminal\tui.json'
# Your keys on top of Golaam's (board "Batch 3", D): terminal\terminal-config.ts writes the two as
# one file in the home; if that fails for any reason, Golaam's own settings as before.
try {
  $merged = & bun (Join-Path $GolaamDir 'terminal\terminal-config.ts') $HomeDir 2>$null | Select-Object -Last 1
  if ($LASTEXITCODE -eq 0 -and $merged -and (Test-Path -LiteralPath $merged)) { $env:OPENCODE_TUI_CONFIG = $merged }
} catch {}
# Your keys file, for Golaam's own keys and /keybindings (terminal\keybindings-door.ts).
$env:GOLAAM_KEYS_FILE = Join-Path $HomeDir 'keybindings.json'
# Its name in the title, the update message and the crash screen; crash reports stay here.
$env:OPENCODE_APP_NAME = 'Golaam'
$env:OPENCODE_APP_SHORT_NAME = 'Golaam'
$env:OPENCODE_CRASH_REPORT = 'plain'
# Its exit screen: how to carry on that chat here.
$env:OPENCODE_CONTINUE_COMMAND = "$(Get-GolaamCommand) -s"
# Golaam says "chat" where OpenCode says "session" (the command list, the "/" menu, past chats).
$env:OPENCODE_SESSION_WORD = 'chat'
# One door for providers: /connect and every other way into OpenCode's "Connect a
# provider" open Golaam's /accounts (its keys in Golaam's one keys file, as on the page).
$env:OPENCODE_CONNECT_COMMAND = 'golaam.accounts'
# Golaam answers a chat's asks from its mode within a moment (routes/opencode.mjs): an ask
# shows its card (and sounds) only if still waiting after half a second, so those never flash.
$env:OPENCODE_ASK_DELAY_MS = '500'
# The prompt between two lines in the mode's colour, with the mode line under it
# (board "the Golaam terminal look"; terminal\golaam-terminal.tsx draws them).
$env:OPENCODE_PROMPT_STYLE = 'lines'
# Each step as "● Run npm test" with what came back on "⎿" lines under it; thinking dimmed;
# the to-do list as a small box (board: steps and results).
$env:OPENCODE_TRANSCRIPT_STYLE = 'dots'
# Chats off the record (/offrecord, board "Off the record" v3) carry this mark: never in the
# terminal's chat list, never in its ↑ history (routes/opencode.mjs OFF_RECORD_MARK).
$env:OPENCODE_HIDE_SESSION_KEY = 'golaamOffRecord'
# OpenCode's own updater never runs inside Golaam, as for the engine (routes/opencode.mjs): from
# v1.19.5 its terminal offers OpenCode 2.0, which deletes the engine Golaam runs on.
$env:OPENCODE_DISABLE_AUTOUPDATE = '1'
# Warnings and errors only, as the engine logs (routes/opencode.mjs): at INFO the terminal's
# own log keeps every step of every chat. A level already set (to look into a problem) wins.
if (-not $env:OPENCODE_LOG_LEVEL) { $env:OPENCODE_LOG_LEVEL = 'WARN' }
# For Golaam's footers (terminal\golaam-terminal.tsx): this build, and where the page is.
# No .git (a one-line or ZIP install) or no git at all: no build number, never a stop (found
# live 2026-12-14: under 'Stop' git's "not a git repository" ended the launcher, so `golaam` never opened).
$build = try { (& git -C $repo rev-parse --short HEAD 2>$null) } catch { $null }
$env:GOLAAM_VERSION = if ($build) { "build $build" } else { '' }
$env:GOLAAM_WEB_URL = "http://127.0.0.1:$($running.port)/"
# The page's access token, for the status bar's plan usage (its own name: GOLAAM_WEB_TOKEN would set a server's).
$env:GOLAAM_PAGE_TOKEN = $running.token
$env:XDG_DATA_HOME = Join-Path $oc 'data'
$env:XDG_CACHE_HOME = Join-Path $oc 'cache'
$env:XDG_CONFIG_HOME = Join-Path $oc 'config'
$env:XDG_STATE_HOME = Join-Path $oc 'state'
$env:OPENCODE_DISABLE_CLAUDE_CODE = '1'
$env:OPENCODE_SERVER_PASSWORD = $running.engine.password
$env:GOLAAM_TERMINAL = '1'
& bun @attach
exit $LASTEXITCODE
