@echo off
setlocal
cd /d "%~dp0.." || exit /b 1
"%~dp0..\backend\.venv\Scripts\python.exe" -m companion.host
exit /b %errorlevel%
