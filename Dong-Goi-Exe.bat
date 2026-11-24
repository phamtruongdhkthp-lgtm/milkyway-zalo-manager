@echo off
chcp 65001 > nul
title MILKYWAY ZALO MANAGER - ĐÓNG GÓI BỘ CÀI ĐẶT WINDOWS (.EXE)
color 0e

echo ======================================================================
echo       MILKYWAY ZALO MANAGER - BIÊN DỊCH BỘ CÀI ĐẶT WINDOWS (.EXE)
echo ======================================================================
echo.
echo Cac tuy chon:
echo   [1] Dong goi ban Setup (.exe cai dat nsis)
echo   [2] Dong goi ban Portable (.exe chay ngay khong can cai dat)
echo   [3] Dong goi ca hai ban (Setup + Portable)
echo.

set /p choice="Nhap lua chon cua ban (1, 2 hoac 3): "

cd /d "%~dp0"

echo [*] Dang bien dich giao dien (npm run build)...
call npm run build

if "%choice%"=="1" (
    echo [*] Dang tao bo cai dat Windows Setup (.exe)...
    npx electron-builder --win nsis
) else if "%choice%"=="2" (
    echo [*] Dang tao ban chay ngay Portable (.exe)...
    npx electron-builder --win portable
) else (
    echo [*] Dang tao ca hai ban Setup va Portable...
    npx electron-builder --win nsis portable
)

echo.
echo ======================================================================
echo Hoan tat! Tep cai dat duoc luu trong thu muc: "%~dp0release"
echo ======================================================================
pause
