@echo off
cd /d "%~dp0"
call npm.cmd run shop
if errorlevel 1 pause
