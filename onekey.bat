@echo off
chcp 65001 >nul 2>&1
cd /d "%~dp0"
title ParseFlow - One Key Console

:MENU
node scripts\menu.js
set "choice="
set /p choice=
echo.

if "%choice%"=="1" goto START
if "%choice%"=="2" goto STOP
if "%choice%"=="3" goto RESTART
if "%choice%"=="4" goto STATUS
if "%choice%"=="5" goto DEPS
if "%choice%"=="6" goto BACKUP
if "%choice%"=="7" goto RESTORE
if "%choice%"=="8" goto UPDATE
if "%choice%"=="9" goto LOGS
if "%choice%"=="10" goto PM2
if "%choice%"=="0" exit /b 0
goto MENU

:START
node scripts\control.js start
echo.
pause
goto MENU

:STOP
node scripts\control.js stop
echo.
pause
goto MENU

:RESTART
node scripts\control.js restart
echo.
pause
goto MENU

:STATUS
node scripts\control.js status
echo.
pause
goto MENU

:DEPS
node scripts\control.js deps
echo.
pause
goto MENU

:BACKUP
node scripts\control.js backup
echo.
pause
goto MENU

:RESTORE
node scripts\control.js restore
echo.
pause
goto MENU

:UPDATE
node scripts\control.js update
echo.
pause
goto MENU

:LOGS
node scripts\control.js logs
echo.
pause
goto MENU

:PM2
node scripts\control.js start-pm2
echo.
pause
goto MENU
