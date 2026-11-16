@echo off
REM Point your chess GUI (Arena, CuteChess, BanksiaGUI, Nibbler...) at this file.
"%~dp0.venv\Scripts\python.exe" "%~dp0tabula.py" uci %*
