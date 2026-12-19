@echo off
setlocal
cd /d "%~dp0"
echo Keep this window open while importing from your local Codex.
echo Enter your lab's HTTPS origin only, without a path or query string.
set /p "TEAM_LIBRARY_DESTINATION=Lab HTTPS origin: "
node desktop.js --lab --open
if errorlevel 1 pause
