@echo off
title DropSignal (Local)
cd /d "%~dp0"
echo Starting DropSignal locally...
echo Your browser will open to http://localhost:5173 in a moment.
echo Keep this window open while using DropSignal locally.
echo.
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:5173"
call npm run dev
pause
