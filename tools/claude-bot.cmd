@echo off
rem Starts the Hive Claude bot in this window (double-click, or run from a terminal). Ctrl+C stops it.
rem Options are passed on: claude-bot.cmd --dry-run, --check, --selftest, --verbose
title Hive Claude bot
node "%~dp0claude-bot.mjs" %*
echo.
pause
