@echo off
chcp 65001 > nul
title MILKYWAY ZALO MANAGER - DESKTOP APP (ELECTRON)
color 0a

echo ======================================================================
echo          MILKYWAY ZALO MANAGER - CUA SO DESKTOP NATIVE (ELECTRON)
echo ======================================================================
echo.

cd /d "%~dp0"

if not exist "dist\index.html" (
    echo [*] Dang bien dich giao dien...
    call npm run build
)

echo [*] Dang khoi chay cua so Desktop Electron...
if exist "node_modules\.bin\electron.cmd" (
    call "node_modules\.bin\electron.cmd" .
) else (
    call npx electron .
)
