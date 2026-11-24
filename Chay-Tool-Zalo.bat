@echo off
chcp 65001 > nul
title MILKYWAY ZALO MANAGER - BỘ ĐIỀU KHIỂN ĐA TÀI KHOẢN
color 0b

echo ======================================================================
echo          MILKYWAY ZALO MANAGER - HỆ THỐNG QUẢN LÝ ZALO ĐA TÀI KHOẢN
echo ======================================================================
echo.

cd /d "%~dp0"

:: Kiểm tra node.js
where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [LOI] Khong tim thay Node.js! Vui long cai dat Node.js de tiep tuc.
    pause
    exit /b
)

:: Kiểm tra dist
if not exist "dist\index.html" (
    echo [*] Dang bien dich giao dien nguoi dung (npm run build)...
    call npm run build
)

echo [*] Dang khoi dong Milkyway Zalo Daemon tren cong 3000...
echo [*] Trinh duyet Chrome da ho so se duoc tu dong quan ly tai: C:\MilkywayZalo\Profiles
echo.

:: Mở trình duyệt sau 2 giây
start "" powershell -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:3000'"

:: Chạy server Node
node server.js

pause
