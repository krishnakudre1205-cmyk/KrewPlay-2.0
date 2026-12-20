@echo off
setlocal EnableDelayedExpansion
title Stop KrewPlay PC Media Server
set "PIDFILE=%~dp0.krewplay-server.pid"
set "STOPPED=0"

echo Stopping KrewPlay PC Media Server...

if exist "%PIDFILE%" (
  set /p SERVER_PID=<"%PIDFILE%"
  if defined SERVER_PID (
    taskkill /PID !SERVER_PID! /T /F >nul 2>nul
    if not errorlevel 1 (
      echo Stopped server process !SERVER_PID!.
      set "STOPPED=1"
    )
  )
  del "%PIDFILE%" >nul 2>nul
)

rem Also stop any leftover KrewPlay server started from this folder.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -like '*local-server*server.mjs*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('Stopped KrewPlay server process ' + $_.ProcessId) }" >nul 2>nul

if "!STOPPED!"=="0" (
  echo No running KrewPlay PC server was found.
) else (
  echo KrewPlay PC Media Server stopped.
)
echo You can close the server window now.
timeout /t 3 >nul
