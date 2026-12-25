@echo off
chcp 65001 >nul 2>&1
setlocal EnableDelayedExpansion
title ParseFlow - One Click Installer

echo.
echo  ============================================================
echo    ParseFlow ^· 析流 ^- One Click Installer
echo  ============================================================
echo.

set "REPO=https://github.com/3671656786/parseflow-api.git"
set "TARGET=%~1"
if "%TARGET%"=="" set "TARGET=%~dp0"

echo  [INFO] Target: %TARGET%

REM ---------- 1. Check git ----------
where git >nul 2>&1
if errorlevel 1 (
    echo  [FAIL] git not found. Please install Git for Windows:
    echo         https://git-scm.com/download/win
    goto :END
)
echo  [INFO] git OK

REM ---------- 2. Check Node.js 22+ ----------
where node >nul 2>&1
if errorlevel 1 (
    echo  [FAIL] Node.js not found. Please install Node.js 22 LTS:
    echo         https://nodejs.org/
    goto :END
)
for /f "tokens=*" %%V in ('node -v') do set "NODEVER=%%V"
echo  [INFO] Node version: %NODEVER%

REM ---------- 3. Clone or update (never overwrite local changes) ----------
cd /d "%TARGET%"
if exist ".git" (
    echo  [INFO] Existing repo found. Updating code ^(data / .env preserved^)...
    git fetch origin main
    if errorlevel 1 (
        echo  [FAIL] git fetch failed. Check network or proxy.
        goto :END
    )
    git status --porcelain -uno > "%TEMP%\pf_dirty.txt" 2>nul
    for %%A in ("%TEMP%\pf_dirty.txt") do set "DIRTY=%%~zA"
    if not "%DIRTY%"=="0" (
        echo  [WARN] Local changes detected. Skip overwriting tracked files to protect your edits.
        echo  [WARN] Commit or stash them first, then update again. Continuing with current code.
    ) else (
        git merge --ff-only origin/main
        if errorlevel 1 (
            echo  [WARN] Cannot fast-forward. Keeping current code unchanged.
        ) else (
            echo  [INFO] Code updated.
        )
    )
    if exist "%TEMP%\pf_dirty.txt" del /q "%TEMP%\pf_dirty.txt" >nul 2>&1
) else (
    if exist "src\main.mjs" (
        echo  [INFO] Source directory detected, skip clone.
    ) else (
        echo  [INFO] Cloning repository...
        git clone --depth 1 --branch main "%REPO%" .
        if errorlevel 1 (
            echo  [FAIL] Clone failed. Check network or proxy.
            goto :END
        )
    )
)

REM ---------- 4. Generate .env (no overwrite) ----------
if exist ".env.example" (
    if not exist ".env" (
        copy /Y ".env.example" ".env" >nul
        for /f "tokens=*" %%P in ('powershell -NoProfile -Command "[Convert]::ToBase64String([byte[]](Get-Random -Count 12 -Maximum 256)) -replace '[^A-Za-z0-9]','' | Select-Object -First 1"') do set "GENPASS=%%P"
        if "!GENPASS!"=="" set "GENPASS=ParseFlow2026"
        powershell -NoProfile -Command "(Get-Content '.env' -Raw) -replace '^API_PLATFORM_ADMIN_PASSWORD=.*', 'API_PLATFORM_ADMIN_PASSWORD=!GENPASS!' | Set-Content '.env' -Encoding UTF8" >nul 2>&1
        echo  [INFO] .env created. Initial admin: admin / !GENPASS!
    ) else (
        echo  [INFO] .env exists, preserved.
    )
)

REM ---------- 5. Install dependencies ----------
set "ANS="
set /p "ANS=Install dependencies (npm install --omit=dev)? [Y/n]: "
if /i not "!ANS!"=="n" (
    echo  [INFO] Installing dependencies...
    call npm install --omit=dev
    if errorlevel 1 (
        echo  [WARN] Default registry failed, trying npmmirror...
        call npm install --omit=dev --registry=https://registry.npmmirror.com
        if errorlevel 1 (
            echo  [FAIL] npm install failed.
            goto :END
        )
    )
    echo  [OK] Dependencies ready ^(npm install --omit=dev^).
)

REM ---------- 6. Start ----------
echo  [INFO] Starting ParseFlow...
node scripts\control.js start

echo.
echo  ============================================================
echo   Install complete!
echo   Dir     : %TARGET%
echo   Console : http://127.0.0.1:8790
echo   Menu    : onekey.bat
echo   CLI     : node scripts\control.js ^<start^|stop^|restart^|status^|logs^>
echo  ============================================================

:END
echo.
pause
endlocal
