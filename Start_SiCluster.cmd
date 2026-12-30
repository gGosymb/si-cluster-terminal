@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"
where node.exe > nul 2>&1
if errorlevel 1 (
  echo Node.js not found on PATH. Install Node.js 24 LTS from https://nodejs.org/
  echo Or run the program in a terminal where Node.js is available.
  pause
  exit /b 1
)
echo Si Cluster v20 - Local ^(read-only^)
echo The default browser will open after the local server is ready.
echo Demo mode needs no API key or previous terminal. Press Ctrl+C to stop.
node --use-system-ca "%~dp0server.mjs" --open
if errorlevel 1 (
  echo Server failed to start. Check the message above.
  pause
)
