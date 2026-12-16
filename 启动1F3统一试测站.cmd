@echo off
cd /d "%~dp0"
node --disable-warning=ExperimentalWarning scripts\unified.mjs start
if errorlevel 1 (pause & exit /b 1)
start "" "http://127.0.0.1:14894/#/life"
