@echo off
REM Overnight homework for the signature bots (both run at low priority):
REM   1. Nemesis studies the games you finished that it has not seen, then all of them again more deeply
REM   2. the Novelty hunter prepares every opening position for Move for a rating (instant purple arrow)
REM      and then goes over every opening line at depth "night"
REM The app picks the results up by itself: Menu - Nemesis, Menu - Novelty hunter.
cd /d "%~dp0"
call .venv\Scripts\activate.bat
python scripts\nemesis.py study --deep
python scripts\novelty.py --prepare --depth night
pause
