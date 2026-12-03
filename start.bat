@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. Opening the standalone website instead.
  start "" "%~dp0dist\index.html"
  exit /b 0
)
start "" "http://localhost:4185"
node server.cjs
pause
