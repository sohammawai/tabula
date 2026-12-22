@echo off
REM Puts Tabula on the desktop and in the Start menu, then starts it. Run it once.
cd /d "%~dp0"
if not exist .venv\Scripts\pythonw.exe (
  echo Tabula is not set up yet. Run setup.bat first, then this file again.
  pause
  exit /b 1
)
start "" .venv\Scripts\pythonw.exe tabula_app.pyw --install
