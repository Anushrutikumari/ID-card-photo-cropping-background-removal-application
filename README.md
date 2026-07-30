# BG Remove and Cropping

A premium, high-performance desktop application for automatic background removal and face-centered smart cropping.

---

## Key Features

1. **Intelligent Background Removal**
   - Powered by the advanced **BiRefNet-Portrait** model.
   - Run inside a local, persistent **FastAPI** Python service to avoid model reload overhead.
   - **GPU Acceleration**: CUDA and cuDNN libraries are bundled directly via PIP packages inside the local virtual environment for extremely fast (milliseconds-level) processing.
   - **Sequential Execution**: Processes images one-by-one to maintain a minimal, stable memory/VRAM footprint and prevent system freezes.
   - **Real-Time Progress Indicators**: Iterative queue processing lets you monitor status percentage indicators dynamically image-by-image.

2. **Automated & Manual Cropping**
   - Auto-frames faces using MediaPipe's vision models.
   - Customizable cropping margins (Left, Right, Top, Bottom) via simple slider options.
   - **Manual Crop Editor**: Zoom, edit, preview, and crop individual images manually via an interactive React-Crop modal viewport.

3. **Premium UI & Dark Mode**
   - Elegant dark theme scheme utilizing state-of-the-art slate/indigo layouts.
   - Smooth transitions and interactive overlays.
   - Responsive layouts optimized for bulk processing.

---

## Architecture

```
[ Frontend (React + TS) ] --(seq queue)--> [ Express Server (Proxy) ]
                                                     |
                                            (local HTTP proxy)
                                                     v
                                            [ FastAPI Server ]
                                                     |
                                            [ PyTorch / CUDA ]
```

---

## Getting Started

### Prerequisites
- **Node.js** (v18+)
- **Python** (3.10+)

### Setup
1. **Install Node.js dependencies**:
   ```bash
   npm install
   ```

2. **Configure Python virtual environment**:
   Create a virtual environment named `.venv` in the `bg_remover` folder, activate it, and install required libraries:
   ```bash
   cd bg_remover
   python -m venv .venv
   .venv\Scripts\activate
   pip install -r requirements.txt
   ```

3. **Download Model Assets**:
   Download the segmentation models:
   ```bash
   npm run build
   ```

---

## Running the Application

- **Development Mode**: Spawns the FastAPI service and Vite client watcher:
  ```bash
  npm run dev
  ```
  Access the web interface at [http://localhost:3000](http://localhost:3000).

- **Desktop App (Electron) Development**:
  ```bash
  npm run electron:dev
  ```

- **Compile & Package Desktop Distribution**:
  ```bash
  npm run electron:build
  ```
  The packaged ZIP distributions will be generated inside the `dist-desktop/` directory.
