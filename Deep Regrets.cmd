@echo off
rem Starts the game server and opens the game in the browser. Closing this window stops the server.
title Deep Regrets
cd /d "%~dp0"
if "%PORT%"=="" set PORT=2567

where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get it from https://nodejs.org and try again.
  pause
  exit /b 1
)

netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo The server is already running. Opening the game.
  start "" "http://localhost:%PORT%"
  exit /b 0
)

if not exist node_modules (
  echo First start: installing packages.
  call npm install
)

echo Starting the server. The game opens in your browser in a moment.
echo Keep this window open while you play. Close it to stop the game for everyone.
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "foreach ($i in 1..90) { try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://localhost:%PORT% | Out-Null; Start-Process http://localhost:%PORT%; break } catch { Start-Sleep 1 } }"
call npm run dev:server
echo.
echo The server has stopped.
pause
