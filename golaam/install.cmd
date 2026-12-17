@echo off
REM golaam-next installer for Windows: double-click it, or run it from cmd or
REM PowerShell, from any folder. It runs install.ps1 (next to this file)
REM through PowerShell, which cmd cannot do by itself.
REM
REM   install.cmd                 install
REM   install.cmd -Uninstall      remove everything it added
REM   install.cmd -SkipPackages   the command only
REM
REM `%~dp0` is this file's own folder, so the current folder does not matter.
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "code=%ERRORLEVEL%"
REM Opened by a double-click, the window would close before anyone could read
REM it: wait for a key then (a window someone typed into stays open anyway).
echo %cmdcmdline% | find /i "%~0" >nul && if not defined GOLAAM_NEXT_INSTALL_NOPAUSE pause
exit /b %code%
