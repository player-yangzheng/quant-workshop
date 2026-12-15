@echo off
setlocal
cd /d "%~dp0"
set "PY=apps\QuantLab\.venv\Scripts\python.exe"
if not exist "%PY%" (
  if not exist ".venv\Scripts\python.exe" (
    py -3.12 -m venv .venv || goto failed
  )
  set "PY=.venv\Scripts\python.exe"
)
"%PY%" -B -c "import numpy,pandas,pyarrow,starlette,uvicorn,requests,httpx" 2>nul
if errorlevel 1 (
  "%PY%" -m pip install -r requirements.txt || goto failed
)
if not exist "dist\index.html" (
  if not exist "node_modules\.bin\vite.cmd" (
    call npm ci || goto failed
  )
  call npm run build || goto failed
)
set "OPEN=--open"
if /I "%~1"=="--no-browser" set "OPEN="
"%PY%" -B -X utf8 -m workshop %OPEN%
if errorlevel 1 goto failed
exit /b 0
:failed
echo Unable to start workshop. Check Python 3.12, Node.js and port 8765.
pause
exit /b 1
