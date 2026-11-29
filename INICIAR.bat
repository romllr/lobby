@echo off
title Lobby
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando (so na primeira vez)...
  call npm install
)
start "" http://localhost:3000
node server.js --tunnel
pause
