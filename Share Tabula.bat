@echo off
REM The whole of Tabula on a link, for everybody. Keep this window open while you share.
REM Only for people with the password: take out --open below.
title Tabula online
cd /d "%~dp0"
call .venv\Scripts\activate.bat
python tabula.py share --open
pause
