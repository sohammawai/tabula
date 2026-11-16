@echo off
REM Finds the fastest way to run Tabula on this PC (CPU threads, Intel GPU via OpenVINO, PyTorch GPU) and uses it.
cd /d "%~dp0"
call .venv\Scripts\activate.bat
python tabula.py accel %*
pause
