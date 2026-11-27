@echo off
setlocal EnableExtensions EnableDelayedExpansion
cd /d "%~dp0"
title Listing Studio

echo ====================================
echo   Listing Studio  Shang Jia Gong Chang
echo ====================================
echo.

set "NODE_EXE="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
if not defined NODE_EXE (
    set "NODE_EXE=%USERPROFILE%\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
)
if not exist "!NODE_EXE!" (
    echo [ERROR] Node.js not found. Install Node.js or restore the bundled DSH Node runtime.
    pause
    exit /b 1
)
for %%I in ("!NODE_EXE!") do set "NODE_DIR=%%~dpI"
set "PATH=!NODE_DIR!;!PATH!"
echo Using Node: !NODE_EXE!
echo.

if not exist "node_modules" (
    echo Installing dependencies...
    "!NODE_EXE!" -e "const{execSync}=require('node:child_process');execSync('npm install --no-fund --no-audit',{stdio:'inherit'})"
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed.
        pause
        exit /b 1
    )
)

"!NODE_EXE!" start.mjs
set "EXIT_CODE=!ERRORLEVEL!"
if not "!EXIT_CODE!"=="0" (
    echo.
    echo [ERROR] Listing Studio could not start. Review the error above.
    pause
)
exit /b !EXIT_CODE!
