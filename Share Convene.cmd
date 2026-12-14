@echo off
title Convene - public link (keep this window open)
cd /d "%~dp0"
set "PATH=%ProgramFiles%\nodejs;%PATH%"
node scripts\share.mjs
pause
