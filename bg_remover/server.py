import os
import sys

# Configure DLL search path and patch DLL name version mismatches on Windows
# before importing onnxruntime, rembg, or torch.
if sys.platform == "win32":
    import shutil
    print("[FastAPI] Configuring DLL directories for NVIDIA CUDA packages...")
    for path in sys.path:
        if "site-packages" in path and os.path.isdir(path):
            nvidia_dir = os.path.join(path, "nvidia")
            if os.path.isdir(nvidia_dir):
                for sub in os.listdir(nvidia_dir):
                    bin_path = os.path.join(nvidia_dir, sub, "bin")
                    if os.path.isdir(bin_path):
                        # Dynamic patching to resolve CUDA 12 vs 13 naming mismatch of newer ONNX Runtime builds on Windows
                        for file in os.listdir(bin_path):
                            if file.endswith("64_12.dll"):
                                target_name = file.replace("64_12.dll", "64_13.dll")
                                target_path = os.path.join(bin_path, target_name)
                                if not os.path.exists(target_path):
                                    source_path = os.path.join(bin_path, file)
                                    try:
                                        shutil.copy2(source_path, target_path)
                                        print(f"[FastAPI] Patched CUDA DLL mismatch: Copied {file} -> {target_name}")
                                    except Exception as copy_err:
                                        print(f"[FastAPI] Failed to copy {file} -> {target_name}: {copy_err}")
                            elif file.endswith("Lt64_12.dll"):
                                target_name = file.replace("Lt64_12.dll", "Lt64_13.dll")
                                target_path = os.path.join(bin_path, target_name)
                                if not os.path.exists(target_path):
                                    source_path = os.path.join(bin_path, file)
                                    try:
                                        shutil.copy2(source_path, target_path)
                                        print(f"[FastAPI] Patched CUDA DLL mismatch: Copied {file} -> {target_name}")
                                    except Exception as copy_err:
                                        print(f"[FastAPI] Failed to copy {file} -> {target_name}: {copy_err}")
                        try:
                            os.add_dll_directory(bin_path)
                            print(f"[FastAPI] Added DLL search directory: {bin_path}")
                        except Exception as e:
                            print(f"[FastAPI] Failed to register DLL directory {bin_path}: {e}")
                        # Prepend to system PATH so cuDNN sub-engines can load dynamically
                        os.environ["PATH"] = bin_path + os.pathsep + os.environ["PATH"]

import io
import base64
import cv2
import numpy as np
from PIL import Image
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel
from typing import List

# Import rembg and onnxruntime AFTER DLL directories have been set up
from rembg import remove, new_session
import onnxruntime
try:
    if hasattr(onnxruntime, "preload_dlls"):
        onnxruntime.preload_dlls()
except Exception as e:
    print(f"[FastAPI] DLL preloading warning: {e}")

# Load model local path environment
script_dir = os.path.dirname(os.path.abspath(__file__))
model_dir = os.path.join(script_dir, "model")
os.makedirs(model_dir, exist_ok=True)
os.environ["U2NET_HOME"] = model_dir

# Add pooch monkeypatch to load local quantized model without hash check or download
import pooch
_orig_retrieve = pooch.retrieve
def custom_retrieve(*args, **kwargs):
    url = args[0] if len(args) > 0 else kwargs.get("url", "")
    if "BiRefNet-portrait" in url or "birefnet-portrait" in url:
        model_path = os.path.join(model_dir, "birefnet-portrait.onnx")
        if os.path.exists(model_path):
            print(f"[Pooch Patch] Overriding retrieval path with local model: {model_path}")
            return model_path
    return _orig_retrieve(*args, **kwargs)
pooch.retrieve = custom_retrieve

# Initialize rembg session once with GPU settings
# Enable GPU (CUDA) options, and default to CPU if unavailable
print("[FastAPI] Initializing rembg session...")
session = new_session(
    "birefnet-portrait",
    providers=[
        (
            "CUDAExecutionProvider",
            {
                "device_id": 0,
                "arena_extend_strategy": "kNextPowerOfTwo",
                "cudnn_conv_algo_search": "EXHAUSTIVE",
                "do_copy_in_default_stream": True,
            }
        ),
        "CPUExecutionProvider"
    ]
)
print("[FastAPI] rembg session loaded successfully!")



app = FastAPI(title="Background Remover API")

class ImageItem(BaseModel):
    id: str
    name: str
    base64: str

class ImageBatchRequest(BaseModel):
    images: List[ImageItem]

class ProcessedImage(BaseModel):
    id: str
    base64: str


class ImageBatchResponse(BaseModel):
    images: List[ProcessedImage]


def resize_if_needed(image, max_size=1400):
    width, height = image.size
    if max(width, height) > max_size:
        scale = max_size / max(width, height)
        new_width = int(width * scale)
        new_height = int(height * scale)
        # Use BICUBIC for 5-8x faster resizing with identical neural network segmentation accuracy
        resample_filter = getattr(Image, "Resampling", Image).BICUBIC
        image = image.resize(
            (new_width, new_height),
            resample_filter
        )
    return image


def remove_halo(img):
    img = np.array(img)
    # Fast split/merge-less vectorized operations
    a = img[..., 3]
    alpha = a.astype(np.float32) / 255.0
    
    # We only apply the halo removal to edge pixels
    edge_mask = (alpha > 0.0) & (alpha < 1.0)
    
    if np.any(edge_mask):
        # Apply alpha multiplication to RGB channels simultaneously
        rgb = img[..., :3].astype(np.float32)
        # Multiply edge pixels by alpha
        rgb[edge_mask] *= alpha[edge_mask][:, np.newaxis]
        img[..., :3] = np.clip(rgb, 0, 255).astype(np.uint8)
        
    # Apply Gaussian Blur to alpha channel to smooth edges
    img[..., 3] = cv2.GaussianBlur(a, (3, 3), 0)
    return Image.fromarray(img)


@app.post("/remove-bg", response_model=ImageBatchResponse)
async def remove_background(request: ImageBatchRequest):
    processed_images = []
    
    print(f"[FastAPI] Processing batch of {len(request.images)} images sequentially...")
    
    for idx, img_item in enumerate(request.images, start=1):
        try:
            print(f"[FastAPI] [{idx}/{len(request.images)}] Processing: {img_item.name}...")
            
            # Decode base64
            header, base64_data = img_item.base64.split(",") if "," in img_item.base64 else ("", img_item.base64)
            image_bytes = base64.b64decode(base64_data)
            
            input_image = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
            input_image = resize_if_needed(input_image)
            
            # Inference (rembg)
            output = remove(input_image, session=session)
            output = remove_halo(output)
            
            # Convert back to PNG base64
            buffered = io.BytesIO()
            # Disable optimize=True and set compress_level=1 for 10x faster encoding latency
            output.save(buffered, format="PNG", compress_level=1)
            out_base64 = base64.b64encode(buffered.getvalue()).decode("utf-8")
            out_data_uri = f"data:image/png;base64,{out_base64}"
            
            processed_images.append(
                ProcessedImage(id=img_item.id, base64=out_data_uri)
            )
            
        except Exception as e:
            print(f"[FastAPI] Error processing {img_item.name}: {e}")
            raise HTTPException(status_code=500, detail=f"Failed to process image {img_item.name}: {str(e)}")
            
    print("[FastAPI] Batch processing completed successfully!")
    return ImageBatchResponse(images=processed_images)


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=8000)
