@echo off
title Resolume Remote
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install it from nodejs.org & pause & exit /b)
:run
node server.mjs %*
if %errorlevel%==3 (pause & exit /b)
echo The remote stopped. Starting it again...
timeout /t 2 >nul
goto run
