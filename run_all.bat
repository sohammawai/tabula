@echo off
REM Full pipeline: Stockfish data -> training -> rated matches. Safe to stop and re-run.
cd /d "%~dp0"
call .venv\Scripts\activate.bat
if not "%1"=="" python tabula.py all --hours %1
if "%1"=="" python tabula.py all --hours 12
pause
