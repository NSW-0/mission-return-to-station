@echo off
rem Double-click to start Mission: Return to Station on Windows.
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and try again.
  pause
  exit /b 1
)
rem Install on the first start, and again if a newer version added a package
rem (serialport reads the Arduino Uno).
set NEED_INSTALL=
if not exist node_modules set NEED_INSTALL=1
if not exist node_modules\serialport set NEED_INSTALL=1
if defined NEED_INSTALL (
  echo Installing packages. This needs internet once.
  call npm install --omit=dev
  if errorlevel 1 (
    echo Install failed. Check the internet connection and try again.
    pause
    exit /b 1
  )
)
node server\index.js
rem Keep the window open only if something went wrong, so the message can be read.
if errorlevel 1 pause
