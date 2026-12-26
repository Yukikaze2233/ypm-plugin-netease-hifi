@echo off
setlocal
chcp 65001 >nul
title NetEase Cloud Music - FLAC
set "NODE_OPTIONS="
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" "%~dp0upload-cloud.mjs"
) else (
  node.exe "%~dp0upload-cloud.mjs"
)
if errorlevel 1 echo Upload did not finish. Check the message above.
pause
