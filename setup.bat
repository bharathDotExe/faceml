@echo off
echo ============================================================
echo  FaceML — Installing Python Dependencies
echo ============================================================
echo.
echo Step 1: Upgrading pip...
python -m pip install --upgrade pip

echo.
echo Step 2: Installing CMake (required by dlib)...
pip install cmake

echo.
echo Step 3: Installing dlib (this may take a few minutes)...
pip install dlib

echo.
echo Step 4: Installing face_recognition and other packages...
pip install face_recognition fastapi "uvicorn[standard]" numpy Pillow python-multipart

echo.
echo ============================================================
echo  Setup complete! You can now run: start_backend.bat
echo ============================================================
pause
