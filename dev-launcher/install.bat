@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
if errorlevel 1 (
    echo.
    echo Setup failed. Press any key to exit...
    pause >nul
    exit /b 1
)
echo.
echo Setup completed successfully.
timeout /t 2 >nul
