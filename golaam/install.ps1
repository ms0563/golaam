# Golaam's installer for Windows.
#
#   golaam\install.cmd                install (double-click it, or run it from cmd)
#   golaam\install.cmd -Uninstall     remove everything it added
#   golaam\install.cmd -SkipPackages  the command only (packages already installed)
#
# install.cmd runs this file through PowerShell, so it works from cmd, from
# PowerShell and from Explorer alike: cmd cannot run a .ps1 by itself, and a
# bare `.\golaam\install.ps1` only works from the checkout's own folder (seen
# 2026-10-02: typed in cmd from the home folder, it failed with "The directory
# name is invalid"). Every command this prints is a full path for that reason.
#
# From the old Golaam's install.ps1. Makes `golaam` (and `golaam-next`, its
# second name) work from PowerShell, cmd and the Start Menu, and installs the
# packages this checkout needs. Adds nothing outside your user profile: no admin
# rights, no machine-wide PATH, no registry beyond the user PATH variable. Never
# touches another program's files: a golaam.cmd it did not make (the old
# Golaam's makes one) stays, and golaam-next is the command then (board "The
# command becomes golaam", 2026-12-11).
#
# What it creates:
#   %USERPROFILE%\.bun\bin\bun.exe     Bun, when it is not there yet: the official release, its SHA-256
#                                      checked against the release's own list (step 9); its folder on your user PATH
#   packages in this checkout          bun install (OpenCode, golaam/src, plugins, engines, Claude on the plan,
#                                      local models, the app; then the app's Electron, about 110 MB once)
#   %USERPROFILE%\.local\bin\golaam.cmd        shim pointing back at this checkout (when no other
#                                              program's golaam.cmd is there)
#   %USERPROFILE%\.local\bin\golaam-next.cmd   the same shim, under Golaam's second name
#   %USERPROFILE%\.local\bin           added to your user PATH if missing
#   Start Menu\Programs\Golaam.lnk             the Golaam app (golaam\app\main.cjs), the orb icon; without
#                                              the app, Golaam in Edge's window (open-golaam.ps1), as before
#                                              (it replaces the older golaam-next.lnk)
# It ends with Golaam's setup checks, the same list as /setup-golaam.
#
# For tests only: GOLAAM_NEXT_INSTALL_BIN, GOLAAM_NEXT_INSTALL_STARTMENU,
# GOLAAM_NEXT_INSTALL_PATHFILE (a file holding PATH instead of the registry),
# GOLAAM_NEXT_INSTALL_BUN (where Bun goes, and "absent" means not found yet),
# GOLAAM_NEXT_BUN_DOWNLOAD (where the release is fetched from) and
# GOLAAM_NEXT_INSTALL_APP (the app's program, or a path that is not there).
[CmdletBinding()]
param([switch]$Uninstall, [switch]$SkipPackages)

$ErrorActionPreference = 'Stop'

# Self-locating: the shim points at wherever this checkout actually lives.
$GolaamDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RepoDir   = Split-Path -Parent $GolaamDir
$BinDir    = if ($env:GOLAAM_NEXT_INSTALL_BIN) { $env:GOLAAM_NEXT_INSTALL_BIN } else { Join-Path $env:USERPROFILE '.local\bin' }
$StartDir  = if ($env:GOLAAM_NEXT_INSTALL_STARTMENU) { $env:GOLAAM_NEXT_INSTALL_STARTMENU } else { Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs' }
$Shim      = Join-Path $BinDir 'golaam-next.cmd'
$MainShim  = Join-Path $BinDir 'golaam.cmd'
$OldLnk    = Join-Path $StartDir 'golaam-next.lnk'
$Launcher  = Join-Path $GolaamDir 'run-golaam-next.ps1'
$AppLauncher = Join-Path $GolaamDir 'open-golaam.ps1'
$Icon      = Join-Path $GolaamDir 'web-ui\public\golaam.ico'
$AppMain   = Join-Path $GolaamDir 'app\main.cjs'
$AppExe    = if ($env:GOLAAM_NEXT_INSTALL_APP) { $env:GOLAAM_NEXT_INSTALL_APP } else { Join-Path $GolaamDir 'app\node_modules\electron\dist\electron.exe' }
# Bun: the version Golaam is built and tested on; where Bun's own installer puts it.
$BunVersion = '1.4.4'
$BunHome   = if ($env:GOLAAM_NEXT_INSTALL_BUN) { $env:GOLAAM_NEXT_INSTALL_BUN } else { Join-Path $env:USERPROFILE '.bun' }
$BunDir    = Join-Path $BunHome 'bin'
# Bun's output and the setup checks are UTF-8; an old console page would garble them.
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }

# The Start Menu name. "Golaam" is also the OLD Golaam's own entry (its
# installer made Golaam.lnk, opening its golaam.cmd), and golaam-next never
# touches the old Golaam (golaam/DEVELOPING.md): an entry is ours only when it opens
# open-golaam.ps1. While the old one is there, ours is "Golaam Next".
$shell = New-Object -ComObject WScript.Shell
# A path in its long form: Windows may write a folder short (RUNNER~1) in one place and long in another
# (GitHub's fresh Windows, 2026-11-06: a shortcut to this program was not known as ours).
function Get-LongPath([string]$p) {
  try { Add-Type -Namespace GolaamInstall -Name LongPath -MemberDefinition '[DllImport("kernel32.dll", CharSet = CharSet.Unicode)] public static extern uint GetLongPathName(string shortPath, System.Text.StringBuilder longPath, uint size);' -ErrorAction Stop } catch { }
  $b = New-Object System.Text.StringBuilder 2048
  try { if ([GolaamInstall.LongPath]::GetLongPathName($p, $b, 2048) -gt 0) { return $b.ToString() } } catch { }
  return $p
}
function Test-OurLnk([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $false }
  $s = $shell.CreateShortcut($path)
  # Edge's window (open-golaam.ps1), or this checkout's app: its program, which starts Golaam by itself (brand.cjs).
  return ($s.Arguments -like '*open-golaam.ps1*') -or ($s.Arguments -like '*app\main.cjs*') -or ($s.TargetPath -and (Get-LongPath $s.TargetPath) -eq (Get-LongPath $AppExe))
}
$PlainLnk = Join-Path $StartDir 'Golaam.lnk'
$NextLnk  = Join-Path $StartDir 'Golaam Next.lnk'
$Lnk = if ((Test-Path -LiteralPath $PlainLnk) -and -not (Test-OurLnk $PlainLnk)) { $NextLnk } else { $PlainLnk }

# A golaam.cmd is ours when it starts a Golaam checkout's launcher (this one's or another clone's); the old
# Golaam's starts its own run-golaam.ps1, and any other program's something else: those are never touched.
function Test-OurShim([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $false }
  return ((Get-Content -LiteralPath $path -Raw) -like '*\golaam\run-golaam-next.ps1*')
}
# Free (nothing there) or ours: the installer may write it.
$MainShimOurs = (-not (Test-Path -LiteralPath $MainShim)) -or (Test-OurShim $MainShim)

function Get-UserPath {
  if ($env:GOLAAM_NEXT_INSTALL_PATHFILE) {
    if (Test-Path $env:GOLAAM_NEXT_INSTALL_PATHFILE) { return (Get-Content -LiteralPath $env:GOLAAM_NEXT_INSTALL_PATHFILE -Raw).Trim() }
    return ''
  }
  return [Environment]::GetEnvironmentVariable('PATH', 'User')
}
function Set-UserPath([string]$value) {
  if ($env:GOLAAM_NEXT_INSTALL_PATHFILE) { [IO.File]::WriteAllText($env:GOLAAM_NEXT_INSTALL_PATHFILE, $value); return }
  [Environment]::SetEnvironmentVariable('PATH', $value, 'User')
}

if ($Uninstall) {
  if (Test-Path $Shim) { Remove-Item $Shim -Force; Write-Host "removed $Shim" }
  # Only a golaam.cmd this installer made: another program's stays.
  if (Test-OurShim $MainShim) { Remove-Item -LiteralPath $MainShim -Force; Write-Host "removed $MainShim" }
  # Only entries that open golaam-next: the old Golaam's "Golaam" stays.
  foreach ($l in @($PlainLnk, $NextLnk)) { if (Test-OurLnk $l) { Remove-Item -LiteralPath $l -Force; Write-Host "removed $l" } }
  if ((Test-Path $OldLnk) -and ($shell.CreateShortcut($OldLnk).TargetPath -like '*golaam-next.cmd')) { Remove-Item $OldLnk -Force; Write-Host "removed $OldLnk" }
  # The bin folder is shared (the old Golaam's commands live there too): it
  # leaves PATH only when nothing else is in it.
  $others = if (Test-Path $BinDir) { @(Get-ChildItem -LiteralPath $BinDir -Force) } else { @() }
  if ($others.Count -eq 0) {
    $current = Get-UserPath
    if ($current) {
      $kept = ($current -split ';' | Where-Object { $_ -and $_.TrimEnd('\') -ne $BinDir.TrimEnd('\') })
      Set-UserPath ($kept -join ';')
      Write-Host "removed $BinDir from your user PATH"
    }
  } else {
    Write-Host "kept $BinDir on your user PATH (other commands are in it)"
  }
  Write-Host ''
  Write-Host 'Uninstalled. This checkout, and Golaam''s home (~/.golaam-next), are untouched.'
  return
}

if (-not (Test-Path $Launcher)) { throw "run-golaam-next.ps1 not found next to install.ps1 (looked in $GolaamDir)" }

# 1. Bun: OpenCode runs on it. Found on PATH or where Bun installs itself; else
#    fetched here (step 9: the installer used to stop and send you to bun.sh).
#    The official release, never a script from the web: its SHA-256 must match
#    the release's own SHASUMS256.txt before anything is unpacked.
function Find-Bun {
  $own = Join-Path $BunDir 'bun.exe'
  if (Test-Path -LiteralPath $own) { return $own }
  if ($env:GOLAAM_NEXT_INSTALL_BUN) { return $null }  # tests: only the throwaway folder counts
  $cmd = Get-Command bun -ErrorAction SilentlyContinue
  if ($cmd) { return $cmd.Source }
  return $null
}
function Install-Bun([string]$why = 'not found') {
  # The CPU decides the build: AVX2, or the "baseline" one for older processors (as Bun's own installer does).
  $avx2 = $false
  try {
    Add-Type -Namespace GolaamInstall -Name Cpu -MemberDefinition '[DllImport("kernel32.dll")] public static extern bool IsProcessorFeaturePresent(int feature);' -ErrorAction Stop
    $avx2 = [GolaamInstall.Cpu]::IsProcessorFeaturePresent(40)
  } catch { }
  $name = if ($avx2) { 'bun-windows-x64' } else { 'bun-windows-x64-baseline' }
  $base = if ($env:GOLAAM_NEXT_BUN_DOWNLOAD) { $env:GOLAAM_NEXT_BUN_DOWNLOAD.TrimEnd('/') } else { "https://github.com/oven-sh/bun/releases/download/bun-v$BunVersion" }
  $work = Join-Path ([IO.Path]::GetTempPath()) ("golaam-bun-" + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $work -Force | Out-Null
  try {
    Write-Host "Bun       ${why}: fetching Bun $BunVersion ($name) from $base"
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    $zip = Join-Path $work "$name.zip"
    $sums = Join-Path $work 'SHASUMS256.txt'
    $ProgressPreference = 'SilentlyContinue'  # PowerShell 5's progress bar makes the download many times slower
    Invoke-WebRequest -UseBasicParsing -Uri "$base/$name.zip" -OutFile $zip
    Invoke-WebRequest -UseBasicParsing -Uri "$base/SHASUMS256.txt" -OutFile $sums
    $want = (Get-Content -LiteralPath $sums | Where-Object { $_ -match "^\s*([0-9a-fA-F]{64})\s+\*?$([regex]::Escape("$name.zip"))\s*$" } | ForEach-Object { $Matches[1] } | Select-Object -First 1)
    if (-not $want) { throw "Bun's release lists no checksum for $name.zip, so it was not used." }
    # .NET itself, not Get-FileHash and Expand-Archive: started from a PowerShell 7 window, Windows PowerShell
    # inherits 7's module folders and cannot find them (GitHub's fresh Windows, 2026-11-06).
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($zip)
    try { $got = -join ($sha.ComputeHash($stream) | ForEach-Object { $_.ToString('x2') }) } finally { $stream.Dispose(); $sha.Dispose() }
    if ($got.ToLower() -ne $want.ToLower()) { throw "The Bun download did not match its checksum (expected $want, got $got), so it was not used. Try again; if it happens again, install Bun from bun.sh." }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, (Join-Path $work 'unzipped'))
    $exe = Get-ChildItem -LiteralPath $work -Recurse -Filter 'bun.exe' | Select-Object -First 1
    if (-not $exe) { throw "Bun's download held no bun.exe." }
    New-Item -ItemType Directory -Path $BunDir -Force | Out-Null
    Copy-Item -LiteralPath $exe.FullName -Destination (Join-Path $BunDir 'bun.exe') -Force
  } finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  }
  # Its folder on the user PATH, as Bun's own installer does: new terminals find `bun`.
  $current = Get-UserPath
  if (-not ($current -and ($current -split ';' | Where-Object { $_.TrimEnd('\') -eq $BunDir.TrimEnd('\') }))) {
    Set-UserPath ($(if ($current) { "$current;$BunDir" } else { $BunDir }))
  }
  Write-Host "Bun       installed in $BunDir (checksum checked; on your user PATH for new terminals)"
  return (Join-Path $BunDir 'bun.exe')
}
# The version a Bun names (bun --version), or nothing when it names none Golaam can read.
function Get-BunVersion([string]$exe) {
  try { $said = & $exe --version 2>$null | Select-Object -First 1 } catch { return $null }
  if ("$said" -match '^\s*(\d+)\.(\d+)\.(\d+)') { return [version]"$($Matches[1]).$($Matches[2]).$($Matches[3])" }
  return $null
}
# A Bun older than Golaam's is replaced (launch night, 2026-12-15: Bun 1.3.14 stopped at "Unknown lockfile
# version"); a newer one, or one that names no version, is used as it is.
$Bun = Find-Bun
if (-not $Bun) { $Bun = Install-Bun 'not found' }
else {
  $have = Get-BunVersion $Bun
  if ($have -and $have -lt [version]$BunVersion) { $Bun = Install-Bun "Bun $have is older than Golaam needs ($BunVersion)" }
  else { Write-Host "Bun       $Bun" }
}

# 2. Packages. --ignore-scripts for OpenCode's: its tree-sitter-powershell
#    build needs Visual Studio's C++ tools, and nothing Golaam uses needs it.
if (-not $SkipPackages) {
  foreach ($step in @(
      @{ Dir = $RepoDir; Args = @('install', '--frozen-lockfile', '--ignore-scripts'); What = 'OpenCode' },
      @{ Dir = (Join-Path $GolaamDir 'src'); Args = @('install', '--frozen-lockfile'); What = 'Golaam''s own' },
      # Golaam's plugins (PDFs, forms, mail, media) and engines (pictures): without them it does not start
      # (found by the fresh-install test, 2026-10-29). Every folder with libraries is here (install.test.mjs).
      @{ Dir = (Join-Path $GolaamDir 'plugins'); Args = @('install', '--frozen-lockfile'); What = 'Golaam''s plugins' },
      @{ Dir = (Join-Path $GolaamDir 'engines'); Args = @('install', '--frozen-lockfile'); What = 'Golaam''s engines' },
      @{ Dir = (Join-Path $GolaamDir 'providers\claude-plan'); Args = @('install', '--frozen-lockfile'); What = 'Claude on the plan' },
      @{ Dir = (Join-Path $GolaamDir 'providers\ollama'); Args = @('install', '--frozen-lockfile'); What = 'Local models (Ollama)' })) {
    Write-Host "packages  $($step.What) ($($step.Dir))"
    Push-Location $step.Dir
    try {
      & $Bun @($step.Args)
      if ($LASTEXITCODE -ne 0) { throw "bun $($step.Args -join ' ') failed in $($step.Dir)" }
    } finally { Pop-Location }
  }
  # The app (step 9): its packages, then Electron's program (about 110 MB, once; Electron 42 fetches it on
  # first start otherwise, and its install.js checks the download's checksums). Optional: when it cannot be
  # fetched, Golaam opens in Edge's window, as before, and this says so.
  $appDir = (Join-Path $GolaamDir 'app')
  Write-Host "packages  The Golaam app ($appDir)"
  Push-Location $appDir
  try {
    & $Bun install --frozen-lockfile
    if ($LASTEXITCODE -eq 0) { & $Bun 'node_modules/electron/install.js' }
    # Fetched: the program starts Golaam by itself, named as our Start menu entry (Golaam, or Golaam Next beside an old
    # Golaam). Electron's own program is never edited (Smart App Control blocks an edited one): one edited before is put
    # back (brand.cjs). The app gives this entry its id, so Start lists Golaam by it (app\start-entry.cjs).
    if ($LASTEXITCODE -ne 0) { Write-Host "app       could not be fetched now: Golaam opens in Edge's window instead. Run this installer again to try once more." } else { & $Bun 'brand.cjs' ([IO.Path]::GetFileNameWithoutExtension($Lnk)) }
  } finally { Pop-Location }
}

# 3. Shim. A .cmd so cmd.exe runs it too; -ExecutionPolicy Bypass so nobody
#    has to loosen their policy for one script they already trust.
if (-not (Test-Path $BinDir)) { New-Item -ItemType Directory -Path $BinDir -Force | Out-Null }
$shimBody = @"
@echo off
REM Generated by Golaam's install.ps1 (golaam-next). Points at the checkout it was run from.
REM Re-run install.ps1 after moving the checkout.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$Launcher" %*
exit /b %ERRORLEVEL%
"@
Set-Content -Path $Shim -Value $shimBody -Encoding ASCII
if ($MainShimOurs) {
  Set-Content -Path $MainShim -Value $shimBody -Encoding ASCII
  Write-Host "command   $MainShim (and golaam-next.cmd)"
} else {
  Write-Host "command   $Shim"
  Write-Host "          golaam is already another program's ($MainShim), so Golaam's command here is golaam-next."
}
$Cmd = if ($MainShimOurs) { 'golaam' } else { 'golaam-next' }

# 4. PATH: user scope only, and only if absent, so re-running is safe.
$userPath = Get-UserPath
$onPath = $userPath -and ($userPath -split ';' | Where-Object { $_.TrimEnd('\') -eq $BinDir.TrimEnd('\') })
if ($onPath) {
  Write-Host "PATH      already contains $BinDir"
} else {
  Set-UserPath ($(if ($userPath) { "$userPath;$BinDir" } else { $BinDir }))
  Write-Host "PATH      added $BinDir (new terminals only)"
}

# 5. Start Menu entry: typing "Golaam" in search opens it in its own window. The
#    app when it is installed (step 9: it starts Golaam itself when needed); else
#    Edge's window (open-golaam.ps1 starts Golaam in the background first).
if (-not (Test-Path $StartDir)) { New-Item -ItemType Directory -Path $StartDir -Force | Out-Null }
if ((Test-Path $OldLnk) -and ($shell.CreateShortcut($OldLnk).TargetPath -like '*golaam-next.cmd')) { Remove-Item $OldLnk -Force }
$sc = $shell.CreateShortcut($Lnk)
$withApp = Test-Path -LiteralPath $AppExe
if ($withApp) {
  $sc.TargetPath     = $AppExe
  # Nothing else once the program starts Golaam by itself (brand.cjs), as Electron's own shortcut starts it.
  $sc.Arguments      = if (Test-Path -LiteralPath (Join-Path (Split-Path $AppExe) 'resources\app\index.js')) { '' } else { "`"$AppMain`"" }
} else {
  $sc.TargetPath     = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $sc.Arguments      = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$AppLauncher`""
}
$sc.WorkingDirectory = $RepoDir
$sc.IconLocation     = "$Icon,0"
$sc.Description      = 'Golaam - your own AI helper, on your own computer'
$sc.Save()
Write-Host "start menu $Lnk ($(if ($withApp) { 'the Golaam app' } else { 'Golaam in Edge''s window' }))"

# 6. What is ready and what is missing: the same checks as /setup-golaam, in words.
#    Only after a real install: with -SkipPackages the packages were not looked at.
if (-not $SkipPackages) {
  Write-Host ''
  & $Bun (Join-Path $GolaamDir 'web-ui\list-setup.mjs') '--no-update' '--text'
}

Write-Host ''
Write-Host "Done. Press Start and type $([IO.Path]::GetFileNameWithoutExtension($Lnk)): it opens in its own window."
if ($Lnk -eq $NextLnk) { Write-Host '(Your old Golaam keeps its own "Golaam" entry; this one is "Golaam Next" beside it.)' }
Write-Host "From a NEW terminal:   $Cmd   (the Golaam terminal)   $Cmd web   (the window)   $Cmd serve   (Golaam itself, here)."
Write-Host ''
Write-Host 'PATH changes never reach already-open terminals - that is Windows, not a failed install.'
Write-Host "Undo anytime with:  `"$(Join-Path $GolaamDir 'install.cmd')`" -Uninstall"
