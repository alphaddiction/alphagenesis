@echo off
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "PORT=3001"

echo Verificando y limpiando procesos previos de Alpha...
taskkill /F /IM electron.exe >nul 2>&1
for /f "tokens=5" %%a in ('netstat -aon ^| findstr :3001 ^| findstr LISTENING') do taskkill /F /PID %%a >nul 2>&1

echo Comprobando componentes esenciales y actualizaciones de Electron...
node scripts/preflight-updater.js

echo Iniciando Alpha Genesis Desktop en puerto %PORT%...
npx electron apps/desktop/main.js
