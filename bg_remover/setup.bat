@echo off
setlocal

echo ============================================================
echo  ID Card Smart Crop - Python Backend Setup
echo ============================================================
echo.

REM Use the .venv python if available, otherwise system python
set PYTHON=python
if exist "%~dp0.venv\Scripts\python.exe" (
    set PYTHON=%~dp0.venv\Scripts\python.exe
    echo [Setup] Using venv Python: %PYTHON%
) else (
    echo [Setup] No .venv found, using system Python.
)

echo.
echo [Step 1/4] Upgrading pip and wheel...
%PYTHON% -m pip install --upgrade pip wheel
if errorlevel 1 (
    echo [ERROR] Failed to upgrade pip. Aborting.
    pause & exit /b 1
)

echo.
echo [Step 2/4] Installing PyTorch with CUDA support...
echo            (Python 3.13 requires cu124 or cu126 — trying each in order)
echo.

REM Uninstall any existing CPU-only torch first
%PYTHON% -m pip uninstall torch torchvision -y >nul 2>&1

REM Try CUDA 12.6 (latest, best for RTX 40xx series)
echo Trying CUDA 12.6...
%PYTHON% -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126 --quiet
%PYTHON% -c "import torch; assert torch.cuda.is_available(), 'CUDA not available'" 2>nul
if not errorlevel 1 (
    echo [OK] PyTorch installed with CUDA 12.6 support.
    goto :torch_done
)

REM Try CUDA 12.4 (Python 3.13 compatible)
echo CUDA 12.6 unavailable, trying CUDA 12.4...
%PYTHON% -m pip uninstall torch torchvision -y >nul 2>&1
%PYTHON% -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu124 --quiet
%PYTHON% -c "import torch; assert torch.cuda.is_available(), 'CUDA not available'" 2>nul
if not errorlevel 1 (
    echo [OK] PyTorch installed with CUDA 12.4 support.
    goto :torch_done
)

REM Try CUDA 12.1 (older, may not have Python 3.13 wheels)
echo CUDA 12.4 unavailable, trying CUDA 12.1...
%PYTHON% -m pip uninstall torch torchvision -y >nul 2>&1
%PYTHON% -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121 --quiet
%PYTHON% -c "import torch; assert torch.cuda.is_available(), 'CUDA not available'" 2>nul
if not errorlevel 1 (
    echo [OK] PyTorch installed with CUDA 12.1 support.
    goto :torch_done
)

REM Final fallback: CPU-only
echo All CUDA builds failed. Installing CPU-only torch...
%PYTHON% -m pip uninstall torch torchvision -y >nul 2>&1
%PYTHON% -m pip install torch torchvision --quiet
echo [WARN] Running on CPU - upscaling will be slower.

:torch_done

echo.
echo [Step 3/4] Installing all remaining requirements...
%PYTHON% -m pip install -r "%~dp0requirements.txt"
if errorlevel 1 (
    echo [ERROR] pip install -r requirements.txt failed. Aborting.
    pause & exit /b 1
)

echo.
echo [Step 4/4] Verifying installation...
%PYTHON% -c "import torch; cuda=torch.cuda.is_available(); print('[OK] torch', torch.__version__, '| CUDA:', cuda, '|', torch.cuda.get_device_name(0) if cuda else 'CPU only')"
%PYTHON% -c "import rembg; print('[OK] rembg installed')"
%PYTHON% -c "import cv2; print('[OK] opencv', cv2.__version__)"

echo.
echo ============================================================
echo  Setup complete! Run the app with:  npm run dev
echo ============================================================
pause
