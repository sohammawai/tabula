@echo off
REM Overnight: GPU trains while ~80%% of the CPU makes new data. Usage: overnight.bat [hours]
cd /d "%~dp0"
call .venv\Scripts\activate.bat
set H=%1
if "%H%"=="" set H=9
python tabula.py overnight --hours %H% --cpu 0.8
pause
