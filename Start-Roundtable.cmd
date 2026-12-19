@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Roundtable requires Node.js 24 or later. Install Node.js and run this file again.
  pause
  exit /b 1
)
echo Keep this window open while using Roundtable. Press Ctrl+C to stop.
node desktop.js --open
if errorlevel 1 pause
