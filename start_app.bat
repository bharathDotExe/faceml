@echo off
echo ============================================================
echo  FaceML — Starting Full Application
echo ============================================================
echo.
echo Starting Python backend on http://localhost:8000 ...
start "FaceML Backend" cmd /k "cd /d "%~dp0backend" && python main.py"

echo Waiting for backend to start...
timeout /t 3 /nobreak >nul

echo Starting frontend on http://localhost:3000 ...
start "FaceML Frontend" cmd /k "cd /d "%~dp0" && npx serve . --listen 3000"

echo.
echo ============================================================
echo  App running at: http://localhost:3000
echo  API Docs at:    http://localhost:8000/docs
echo ============================================================
echo  Close the two command windows to stop the servers.
pause
