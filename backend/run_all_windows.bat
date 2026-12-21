@echo off
setlocal
cd /d "%~dp0"
set "PY=%CD%\.venv\Scripts\python.exe"
if not exist "%PY%" if exist "%CD%\..\.venv\Scripts\python.exe" set "PY=%CD%\..\.venv\Scripts\python.exe"
if not exist "%PY%" (
  py -3 -m venv .venv
  set "PY=%CD%\.venv\Scripts\python.exe"
  "%PY%" -m pip install --upgrade pip
  "%PY%" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
)
if not exist .env "%PY%" setup.py
start "RIS Maintenance Worker" /D "%CD%" "%PY%" "%CD%\worker.py"
"%PY%" -m uvicorn app:app --host 127.0.0.1 --port 8000
