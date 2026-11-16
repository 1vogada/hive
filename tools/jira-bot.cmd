@echo off
rem Starts the Hive Jira / Confluence bot in this window (double-click, or run from a terminal). Ctrl+C stops it.
rem Options are passed on: jira-bot.cmd --check, --dry-run, --once, --verbose
title Hive Jira bot
node "%~dp0jira-bot.mjs" %*
echo.
pause
