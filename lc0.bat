@echo off
REM Tabula's network inside Leela Chess Zero's fast C++ search.
REM   lc0.bat bench            speed on this machine (GPU via DirectML)
REM   lc0.bat match            20 games: lc0 search vs Tabula's own search, same network
REM   lc0.bat rate             rating vs Stockfish (about 4 h)
REM   lc0.bat export           refresh lc0\ files after training a new network
cd /d "%~dp0"
call .venv\Scripts\activate.bat
set A=%1
if "%A%"=="" set A=bench
python tabula.py lc0 %A% %2 %3 %4 %5 %6 %7 %8
pause
