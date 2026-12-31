@echo off
title Deploy DropSignal to Cloudflare
cd /d "%~dp0"
echo ===================================================
echo   DropSignal - One-Click Cloudflare Deploy Wizard
echo ===================================================
echo.
node scripts/deploy-wizard.mjs
echo.
pause
