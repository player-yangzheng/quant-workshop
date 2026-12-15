@echo off
start "Quant Workshop" "%~dp0启动量化工坊.bat" --no-browser
timeout /t 3 /nobreak >nul
start "" "http://127.0.0.1:8765/#review"
