@echo off
setlocal
title KrewPlay PC Media Server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install Node.js LTS from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

echo ==========================================================
echo  KrewPlay PC Media Server
echo ==========================================================
echo  Local Network mode: phone and PC on the same Wi-Fi.
echo  Remote Network mode: optional, uses Tailscale (free).
echo ==========================================================
echo.
set /p MOVIE_FOLDER=Movie folder path (example D:\Movies): 
if "%MOVIE_FOLDER%"=="" (
  echo No folder given.
  pause
  exit /b 1
)

set /p SERVER_PORT=Local port (press Enter for 6789): 
if "%SERVER_PORT%"=="" set SERVER_PORT=6789

set "REMOTE_FLAG="
set /p ENABLE_REMOTE=Start Remote Network sharing if Tailscale is connected? (y/N): 
if /I "%ENABLE_REMOTE%"=="y" set "REMOTE_FLAG=--remote"

echo.
echo Starting KrewPlay PC Media Server...
echo If Windows Firewall asks, allow access on PRIVATE networks only.
echo.
node "%~dp0server.mjs" --folder "%MOVIE_FOLDER%" --port %SERVER_PORT% %REMOTE_FLAG%

echo.
echo Server stopped.
pause
