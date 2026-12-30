@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"
where node.exe > nul 2>&1
if errorlevel 1 (
  echo Node.js not found on PATH. Install Node.js 24 LTS from https://nodejs.org/
  pause
  exit /b 1
)
echo Stop v24 on port 8781 yourself and close its old browser tabs before continuing.
echo This starts static-only option archive migration on 127.0.0.1:8781.
echo No exchange or recorder APIs are available. Do not enter tokens.
echo In the same browser profile, open Si Option and export the archive to JSON.
echo Press Ctrl+C to stop migration mode, then run Start_SiCluster.cmd for v25 on port 8782.
node --use-system-ca "%~dp0server.mjs" --options-migration --port=8781 --open
if errorlevel 1 (
  echo Migration server did not start. If port 8781 is in use, do not stop an unknown process.
  pause
)
