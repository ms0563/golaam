$ErrorActionPreference = 'Stop'

# Start Golaam: the golaam command, and golaam-next, its second name (Windows; run-golaam-next.sh is the same for macOS/Linux).
#
# From the old Golaam's run-golaam-web.ps1. golaam-next keeps its keys and
# settings in its own home (~/.golaam-next, Settings > Keys), so there is no
# .env to load here: this starts the web server on Bun, and the web
# server starts OpenCode itself. It prints the address to open, with
# the access token every request needs. Ctrl+C stops it.
#
#   PORT                 the port (default 3747; the old Golaam uses 3737)
#   GOLAAM_WEB_TOKEN     a fixed token instead of a new one each start

$golaamDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# golaam                 the Golaam terminal (open-terminal.ps1), attached to a
#                        running Golaam (started in the background if needed)
# golaam web             Golaam as an app, in its own window (open-golaam.ps1)
# golaam serve           Golaam itself, here, printing its address (below)
# golaam stop            stop a running Golaam now (closing its last window does too)
# golaam restart         stop it and start it again (after an update)
$first = if ($args.Count -ge 1) { [string]$args[0] } else { '' }
if ($first -eq 'web') {
  & (Join-Path $golaamDir 'open-golaam.ps1') @($args | Select-Object -Skip 1)
  exit $LASTEXITCODE
}
if ($first -eq 'stop' -or $first -eq 'restart') {
  . (Join-Path $golaamDir 'golaam-common.ps1')
  $was = Stop-Golaam
  if ($first -eq 'stop') {
    if ($was) { Write-Host 'Golaam stopped.' } else { Write-Host 'Golaam was not running.' }
    exit 0
  }
  Write-Host 'Starting Golaam again...'
  $cmd = Get-GolaamCommand
  if (Start-GolaamHidden) { Write-Host "Golaam is running again: open it with $cmd or $cmd web."; exit 0 }
  Write-Error "Golaam did not start. What it said is in $LogsDir"
  exit 1
}
if ($first -ne 'serve') {
  & (Join-Path $golaamDir 'open-terminal.ps1') @args
  exit $LASTEXITCODE
}
$args = @($args | Select-Object -Skip 1)

# The server runs on bun, never on a node found first on PATH: an older node
# (20, or 22 before 22.18) cannot load the .ts files it imports (break-it C1).
# golaam-next needs bun anyway: OpenCode runs on it.
# On PATH, else where the installer puts it (~/.bun/bin): a terminal opened before
# the install does not have the new PATH yet (step 9, measured on a fresh Windows).
$bun = Get-Command bun -ErrorAction SilentlyContinue
if (-not $bun) { $bun = Get-Command (Join-Path $env:USERPROFILE '.bun\bin\bun.exe') -ErrorAction SilentlyContinue }
if (-not $bun) {
  throw 'Golaam needs Bun, the program it runs on. Run its installer again (golaam\install.cmd): it sets Bun up.'
}

$server = Join-Path $golaamDir 'web-ui\server.js'
$port = if ($env:PORT) { $env:PORT } else { '3747' }
Write-Host "Golaam: starting on http://localhost:$port (Ctrl+C to stop)."

Set-Location (Split-Path -Parent $golaamDir)
& $bun.Source $server @args
exit $LASTEXITCODE
