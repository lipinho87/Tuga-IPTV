@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo O simulador precisa do Node.js 20 ou superior: https://nodejs.org
  pause
  exit /b 1
)
node server\simulador.mjs
pause
