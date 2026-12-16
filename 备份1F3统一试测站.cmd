@echo off
cd /d "%~dp0"
node --disable-warning=ExperimentalWarning scripts\unified.mjs backup
if errorlevel 1 (pause & exit /b 1)
pause
