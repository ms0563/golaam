# Shared by Golaam's launchers (open-golaam.ps1: the window; open-terminal.ps1:
# the terminal): is a Golaam running, and if not, start one in the background.
#
# A running Golaam keeps <home>\web-server.json: its port, its token and, once
# its engine runs, the engine's address and password (web-ui/routes/
# server-file.mjs). /api/alive confirms it is that Golaam.

$GolaamDir = $PSScriptRoot
$HomeDir = if ($env:GOLAAM_NEXT_HOME) { $env:GOLAAM_NEXT_HOME } else { Join-Path $env:USERPROFILE '.golaam-next' }
$ServerFile = Join-Path $HomeDir 'web-server.json'
$LogsDir = Join-Path $HomeDir 'logs'

# The command to type for Golaam on this computer: golaam, unless the installer found that name another
# program's (board "The command becomes golaam", 2026-12-11: then golaam-next).
function Get-GolaamCommand {
  $bin = if ($env:GOLAAM_NEXT_INSTALL_BIN) { $env:GOLAAM_NEXT_INSTALL_BIN } else { Join-Path $env:USERPROFILE '.local\bin' }
  $main = Join-Path $bin 'golaam.cmd'
  if ((Test-Path -LiteralPath $main) -and ((Get-Content -LiteralPath $main -Raw) -notlike '*\golaam\run-golaam-next.ps1*')) { return 'golaam-next' }
  return 'golaam'
}

function Read-Running {
  if (-not (Test-Path $ServerFile)) { return $null }
  try {
    $s = Get-Content $ServerFile -Raw -Encoding UTF8 | ConvertFrom-Json
    $alive = Invoke-RestMethod -Uri "http://127.0.0.1:$($s.port)/api/alive" -Headers @{ 'x-golaam-token' = $s.token } -TimeoutSec 3
    if ($alive.ok -and $alive.name -eq 'Golaam') { return $s }
  } catch { }
  return $null
}

# Asks a running Golaam to stop (golaam stop), as closing its last window
# does, and waits up to 15 s; whatever is left then is stopped. $true if one was running.
function Stop-Golaam {
  $running = Read-Running
  if (-not $running) { return $false }
  try { Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($running.port)/api/shutdown" -Headers @{ 'x-golaam-token' = $running.token } -TimeoutSec 5 | Out-Null } catch { }
  for ($i = 0; $i -lt 30 -and (Read-Running); $i++) { Start-Sleep -Milliseconds 500 }
  if ((Read-Running) -and $running.pid) { & taskkill.exe /PID $running.pid /T /F | Out-Null }
  return $true
}

# Starts Golaam with no window (its output goes to <home>\logs) and waits up to
# 90 s for it to answer. Returns what Read-Running returns, or $null.
function Start-GolaamHidden {
  New-Item -ItemType Directory -Force $LogsDir | Out-Null
  $launcher = Join-Path $GolaamDir 'run-golaam-next.ps1'
  # Started hidden, Golaam stops a moment after its last window closes ("While Golaam is
  # open" means a window is open; web-ui/routes/presence.mjs). Only this start: serve by hand never does.
  $env:GOLAAM_STOP_WHEN_CLOSED = '1'
  try {
    Start-Process -FilePath 'powershell.exe' -WindowStyle Hidden `
      -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$launcher`"", 'serve') `
      -RedirectStandardOutput (Join-Path $LogsDir 'golaam.log') -RedirectStandardError (Join-Path $LogsDir 'golaam-errors.log') | Out-Null
  } finally {
    Remove-Item Env:GOLAAM_STOP_WHEN_CLOSED -ErrorAction SilentlyContinue
  }
  $running = $null
  for ($i = 0; $i -lt 180 -and -not $running; $i++) {
    Start-Sleep -Milliseconds 500
    $running = Read-Running
  }
  return $running
}
