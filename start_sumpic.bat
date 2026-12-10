@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo   SumPic Studio - 16:9 Random Pastel Collage Generator
echo ========================================================

if not exist ".venv\Scripts\python.exe" (
    echo [INFO] Creating Python virtual environment...
    py -3 -m venv .venv
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt
)

echo [INFO] Starting SumPic Studio at http://127.0.0.1:8775
echo [INFO] Swagger API Docs: http://127.0.0.1:8775/docs
echo.
start "" "http://127.0.0.1:8775"
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8775
pause
