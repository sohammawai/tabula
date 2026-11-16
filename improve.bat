@echo off
REM Keeps improving Tabula: it plays, Stockfish labels the positions it reaches, fine-tune, gate.
REM Usage: improve.bat [hours]   (default 10)
cd /d "%~dp0"
call .venv\Scripts\activate.bat
set H=%1
if "%H%"=="" set H=10
python tabula.py improve --hours %H%
pause
