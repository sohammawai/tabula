@echo off
REM Overnight strength push: fastest inference, Lichess positions, GPU fine-tune, gate, rating. Usage: boost.bat [hours]
cd /d "%~dp0"
call .venv\Scripts\activate.bat
set H=%1
if "%H%"=="" set H=12
python tabula.py boost --hours %H%
pause
