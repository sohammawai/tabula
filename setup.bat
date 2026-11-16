@echo off
REM One-time setup on Windows: virtual environment + dependencies + Stockfish.
cd /d "%~dp0"
set "PYEXE="
REM 1) the py launcher (comes with the python.org installer)
where py >nul 2>nul && set "PYEXE=py -3"
REM 2) a python.org install in the usual per-user location (newest wins)
if not defined PYEXE (
  for /d %%D in ("%LOCALAPPDATA%\Programs\Python\Python3*") do if exist "%%D\python.exe" set "PYEXE="%%D\python.exe""
)
REM 3) whatever "python" is on PATH
if not defined PYEXE set "PYEXE=python"
echo Using: %PYEXE%
%PYEXE% -c "import sys; assert 'MSC' in sys.version, sys.version; print('Python', sys.version.split()[0], 'OK')"
if errorlevel 1 (
  echo.
  echo This Python is not the standard Windows build from python.org ^(MSYS2 / Cygwin builds cannot install PyTorch^).
  echo Install Python 3.12 from https://www.python.org/downloads/ ^(tick "Add python.exe to PATH"^) and run setup.bat again.
  pause
  exit /b 1
)
if not exist .venv\Scripts\python.exe %PYEXE% -m venv .venv
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip
python tabula.py setup
echo.
echo Setup finished. Next: double-click run_all.bat (or: python tabula.py all --hours 12)
pause
