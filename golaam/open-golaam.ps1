# Golaam as an app (board "Golaam as an app", OK'd 2026-10-07): the Start menu's
# "Golaam" and `golaam web`.
#
# 1. A Golaam already running? (golaam-common.ps1 Read-Running)
# 2. If not, start one in the background (no window; its output goes to
#    <home>\logs) and wait until it answers.
# 3. Open it in its own window: Edge or Chrome as an app (--app: no tabs, no
#    address bar), with a browser profile of Golaam's own (<home>\app-window),
#    so Golaam's window never mixes with your browsing. Neither browser: a tab.
#
#   GOLAAM_NEXT_HOME    Golaam's home (default ~/.golaam-next)
#   -DryRun             say what would open, open nothing (tests)
#   -Open <where>       open the page at one place: a section (activity, reach…)
#                       or a Settings tab (settings:memory…); the Next terminal's
#                       doors use it (public/open-link.mjs reads it)
param([switch]$DryRun, [string]$Open)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'golaam-common.ps1')

$running = Read-Running
if (-not $running) {
  if ($DryRun) { Write-Output 'START golaam in the background'; exit 0 }
  $running = Start-GolaamHidden
  if (-not $running) {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("Golaam did not start within 90 seconds.`n`nWhat it said is in:`n$LogsDir", 'Golaam') | Out-Null
    exit 1
  }
}

# Only a known shape is passed on (a word, or settings:<tab>): never anything that could add to the address.
$where = if ($Open -cmatch '^[a-z]+(:[a-z-]+)?$') { "open=$Open" } else { '' }
# A one-time code in the address, never Golaam's key (security L2): the address sits on the
# browser's command line and in its history. The key only if Golaam gave no code (one started
# before codes existed). Not asked in -DryRun (it opens nothing).
$key = "token=$($running.token)"
if (-not $DryRun) {
  try {
    $answer = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:$($running.port)/api/open-code" -Headers @{ 'x-golaam-token' = $running.token } -ContentType 'application/json' -Body '{}' -TimeoutSec 5
    if ($answer.code) { $key = "code=$([uri]::EscapeDataString([string]$answer.code))" }
  } catch { }
}
$url = "http://127.0.0.1:$($running.port)/?$key" + $(if ($where) { "&$where" } else { '' })
$browsers = @(
  (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\Application\msedge.exe'),
  (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
  (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
  (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
) | Where-Object { $_ -and (Test-Path $_) }
$browser = $browsers | Select-Object -First 1
$profile_ = Join-Path $HomeDir 'app-window'
$appArgs = @("--app=$url", "--user-data-dir=`"$profile_`"", '--no-first-run', '--no-default-browser-check')

if ($DryRun) {
  $shown = "http://127.0.0.1:$($running.port)/" + $(if ($where) { "?$where" } else { '' })
  if ($browser) { Write-Output "APP $browser --app=$shown --user-data-dir=$profile_" }
  else { Write-Output "TAB $shown" }
  exit 0
}
if ($browser) { Start-Process -FilePath $browser -ArgumentList $appArgs | Out-Null }
else { Start-Process $url | Out-Null }
