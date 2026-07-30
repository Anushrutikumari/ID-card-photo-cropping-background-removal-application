@echo off
setlocal EnableDelayedExpansion

echo ============================================================
echo  ID Card Smart Crop - Server Setup (Full Install)
echo ============================================================
echo.
echo  This script will:
echo    1. Install Node.js dependencies (npm install)
echo    2. Create Python virtual environment
echo    3. Install Python packages (PyTorch + CUDA + rembg + OpenCV)
echo    4. Download any missing model files
echo    5. Add Windows Firewall rule
echo    6. Verify everything works
echo.
echo  Prerequisites:
echo    - Node.js 18+  (in PATH)
echo    - Python 3.10+ (in PATH)
echo    - NVIDIA GPU Drivers (for CUDA acceleration)
echo    - Internet connection (for downloading packages)
echo.
echo ============================================================
echo.

REM ── Step 1: Check Node.js ──────────────────────────────────────
echo [Step 1/6] Checking Node.js...
node --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Node.js not found in PATH.
    echo         Download from: https://nodejs.org/
    pause & exit /b 1
)
for /f "delims=" %%v in ('node --version') do echo [OK] Node.js %%v found.

REM ── Step 2: Check Python ───────────────────────────────────────
echo.
echo [Step 2/6] Checking Python...
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found in PATH.
    echo         Download from: https://www.python.org/downloads/
    echo         Make sure to check "Add Python to PATH" during install.
    pause & exit /b 1
)
for /f "delims=" %%v in ('python --version') do echo [OK] %%v found.

REM ── Step 3: Install Node.js dependencies ───────────────────────
echo.
echo [Step 3/6] Installing Node.js dependencies...
echo          (This may take a few minutes on first run)
cd /d "%~dp0"
call npm install --omit=dev
if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause & exit /b 1
)
echo [OK] Node.js dependencies installed.

REM ── Step 4: Setup Python virtual environment ───────────────────
echo.
echo [Step 4/6] Setting up Python virtual environment...

set "VENV_DIR=%~dp0bg_remover\.venv"

if not exist "%VENV_DIR%" (
    echo [INFO] Creating new virtual environment...
    python -m venv "%VENV_DIR%"
    if errorlevel 1 (
        echo [ERROR] Failed to create Python venv.
        pause & exit /b 1
    )
    echo [OK] Virtual environment created.
) else (
    echo [INFO] Virtual environment already exists. Skipping creation.
)

set "VENV_PYTHON=%VENV_DIR%\Scripts\python.exe"

REM Run the Python setup script (installs PyTorch with CUDA + all requirements)
echo.
echo [INFO] Installing Python packages (PyTorch, CUDA, rembg, OpenCV)...
echo        This may take 10-15 minutes on first run.
echo.
cd /d "%~dp0bg_remover"
call setup.bat
cd /d "%~dp0"

REM ── Step 5: Download model files if missing ────────────────────
echo.
echo [Step 5/6] Checking model files...

if not exist "%~dp0bg_remover\model\birefnet-portrait.onnx" (
    echo [WARN] birefnet-portrait.onnx not found!
    echo        This model (~490 MB) must be placed in bg_remover\model\
    echo        It should have been included in the deployment package.
) else (
    echo [OK] birefnet-portrait.onnx found.
)

REM Download MediaPipe models + WASM files if missing
if not exist "%~dp0dist\models\pose_landmarker_lite.task" (
    echo [INFO] Downloading MediaPipe models...
    node download-models.cjs
) else (
    echo [OK] MediaPipe models found.
)

REM ── Step 6: Firewall ───────────────────────────────────────────
echo.
echo [Step 6/6] Adding Windows Firewall rule for port 3000...
netsh advfirewall firewall delete rule name="ID Card Smart Crop" >nul 2>&1
netsh advfirewall firewall add rule name="ID Card Smart Crop" dir=in action=allow protocol=TCP localport=3000 >nul 2>&1
if errorlevel 1 (
    echo [WARN] Could not add firewall rule. Run this script as Administrator.
) else (
    echo [OK] Firewall rule added (TCP port 3000 inbound).
)

REM ── Verify ─────────────────────────────────────────────────────
echo.
echo ============================================================
echo  Verifying installation...
echo ============================================================
echo.

echo --- Node.js ---
node --version

echo.
echo --- Python venv ---
"%VENV_PYTHON%" --version

echo.
echo --- PyTorch + CUDA ---
"%VENV_PYTHON%" -c "import torch; cuda=torch.cuda.is_available(); print('[OK] PyTorch', torch.__version__, '| CUDA:', cuda, '|', torch.cuda.get_device_name(0) if cuda else 'CPU only')"

echo.
echo --- rembg ---
"%VENV_PYTHON%" -c "import rembg; print('[OK] rembg installed')"

echo.
echo --- OpenCV ---
"%VENV_PYTHON%" -c "import cv2; print('[OK] OpenCV', cv2.__version__)"

echo.
echo --- ONNX Runtime ---
"%VENV_PYTHON%" -c "import onnxruntime as ort; print('[OK] ONNX Runtime', ort.__version__, '| Providers:', ort.get_available_providers())"

echo.
echo ============================================================
echo  Setup complete!
echo.
echo  To start the application:
echo    npm start
echo.
echo  For production (auto-restart + run as service):
echo    npm install -g pm2
echo    pm2 start ecosystem.config.cjs
echo    pm2 save
echo.
echo  Access the app at:
echo    http://localhost:3000   (from this machine)
echo    http://YOUR_IP:3000    (from other machines)
echo ============================================================
pause
