@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
  py -3.12 -m venv .venv || python -m venv .venv || goto failed
)
if not exist .venv\ready (
  .venv\Scripts\python.exe -m pip install -r requirements.txt || goto failed
  echo installed>.venv\ready
)
if not exist web\dist\index.html (
  call npm --prefix web ci || goto failed
  call npm --prefix web run build || goto failed
)
.venv\Scripts\python.exe launch.py || goto failed
exit /b
:failed
echo Check the error above and README.md.
pause
