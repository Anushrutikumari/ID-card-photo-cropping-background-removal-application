/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect } from "react";
import { Upload, Crop, Download, Image as ImageIcon, Loader2, CheckCircle2, XCircle, Trash2, Play, Pause, ChevronDown, ChevronUp, Layers, MousePointerSquareDashed, FolderDown, Save, ChevronLeft, ChevronRight, Sun, Moon } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { PoseLandmarker, ImageSegmenter, FilesetResolver } from "@mediapipe/tasks-vision";
import JSZip from "jszip";
import { saveAs } from "file-saver";
import ReactCrop, { type Crop as IReactCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';

// Import our IndexedDB cached disk-storage helpers
import { saveFile, getFile, deleteFile, clearAllFiles } from "./db";

interface FileItem {
  id: string;
  name: string;
  status: 'pending' | 'processing' | 'success' | 'error';
  errorMsg?: string;
  cropRect?: { x: number, y: number, width: number, height: number };

}

interface DbImageProps extends Omit<React.ImgHTMLAttributes<HTMLImageElement>, "type"> {
  id: string;
  type: "original" | "bgRemoved" | "result";
  isDarkMode?: boolean;
}

/**
 * Highly optimized image component that fetches Blobs from IndexedDB
 * on-demand and revokes the generated Object URLs on unmount to release RAM.
 */
function DbImage({ id, type, isDarkMode, ...props }: DbImageProps) {
  const [src, setSrc] = useState<string>("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    let objectUrl = "";

    const load = async () => {
      try {
        const file = await getFile(id);
        if (!isMounted) return;
        if (file) {
          const blob = type === "result" && file.resultBlob
            ? file.resultBlob
            : type === "bgRemoved" && file.bgRemovedBlob
              ? file.bgRemovedBlob
              : file.originalBlob;
          objectUrl = URL.createObjectURL(blob);
          setSrc(objectUrl);
        }
      } catch (err) {
        console.error("Failed to load image from IndexedDB", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    load();

    return () => {
      isMounted = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [id, type]);

  if (loading) {
    return (
      <div className={`w-full h-full flex items-center justify-center transition-colors ${isDarkMode ? 'bg-gray-800/50' : 'bg-gray-50/50'}`}>
        <Loader2 className={`w-5 h-5 animate-spin ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`} />
      </div>
    );
  }

  if (!src) {
    return (
      <div className={`w-full h-full flex items-center justify-center font-medium text-xs transition-colors ${isDarkMode ? 'bg-gray-900/50 text-gray-500' : 'bg-gray-100/50 text-gray-400'}`}>
        No Image
      </div>
    );
  }

  return <img src={src} {...props} />;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function base64ToBlob(base64: string, mimeType = "image/png"): Blob {
  const byteString = atob(base64.split(",")[1]);
  const ab = new ArrayBuffer(byteString.length);
  const ia = new Uint8Array(ab);
  for (let i = 0; i < byteString.length; i++) {
    ia[i] = byteString.charCodeAt(i);
  }
  return new Blob([ab], { type: mimeType });
}

export default function App() {
  const [queue, setQueue] = useState<FileItem[]>([]);
  const [isProcessingQueue, setIsProcessingQueue] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const stopRequestedRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [isModelLoading, setIsModelLoading] = useState(true);
  const [modelLoadError, setModelLoadError] = useState<string | null>(null);
  const [editingItem, setEditingItem] = useState<FileItem | null>(null);
  const [editImageSrc, setEditImageSrc] = useState<string>("");
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStatusText, setDownloadStatusText] = useState("");
  const [downloadTitle, setDownloadTitle] = useState("Generating ZIP Archive");
  const [crop, setCrop] = useState<IReactCrop>();
  const [completedCrop, setCompletedCrop] = useState<IReactCrop>();
  const [processingStats, setProcessingStats] = useState({ total: 0, done: 0 });
  const [processMode, setProcessMode] = useState<'crop' | 'bg' | 'both'>('both');

  const [downloadTarget, setDownloadTarget] = useState<'cropped' | 'bgRemoved'>('cropped');
  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    const saved = localStorage.getItem("theme");
    return saved !== "light";
  });



  useEffect(() => {
    localStorage.setItem("theme", isDarkMode ? "dark" : "light");
    if (isDarkMode) {
      document.documentElement.classList.add("dark");
    } else {
      document.documentElement.classList.remove("dark");
    }
  }, [isDarkMode]);

  const editImageRef = useRef<HTMLImageElement>(null);

  // Crop parameters
  const [leftMargin, setLeftMargin] = useState(0.20);
  const [rightMargin, setRightMargin] = useState(-0.10);
  const [topMargin, setTopMargin] = useState(40);
  const [bottomMargin, setBottomMargin] = useState(0.05);

  const poseLandmarkerRef = useRef<PoseLandmarker | null>(null);
  const segmenterRef = useRef<ImageSegmenter | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  // Restore queue metadata from localStorage on startup
  useEffect(() => {
    const savedQueue = localStorage.getItem("smart_crop_queue");
    if (savedQueue) {
      try {
        setQueue(JSON.parse(savedQueue));
      } catch (e) {
        console.error("Failed to restore queue metadata", e);
      }
    }
  }, []);

  // Sync queue metadata to localStorage whenever the queue structure updates
  useEffect(() => {
    if (queue.length > 0) {
      localStorage.setItem("smart_crop_queue", JSON.stringify(queue));
    } else {
      localStorage.removeItem("smart_crop_queue");
    }
  }, [queue]);

  // Reset paused state if queue is empty
  useEffect(() => {
    if (queue.length === 0) {
      setIsPaused(false);
    }
  }, [queue]);

  // Load the original image target into the cropper editor modal on-demand
  useEffect(() => {
    let objectUrl = "";
    if (editingItem) {
      const loadEditTarget = async () => {
        try {
          const fileData = await getFile(editingItem.id);
          if (fileData) {
            const blobToLoad = fileData.bgRemovedBlob || fileData.originalBlob;
            objectUrl = URL.createObjectURL(blobToLoad);
            setEditImageSrc(objectUrl);
          }
        } catch (err) {
          console.error("Failed to load crop edit target:", err);
        }
      };
      loadEditTarget();
    } else {
      setEditImageSrc("");
    }

    return () => {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [editingItem]);

  // Load MediaPipe models locally (100% offline) on startup
  useEffect(() => {
    let isMounted = true;
    const initModel = async () => {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          "./wasm"
        );
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: "./models/pose_landmarker_lite.task",
            delegate: "GPU"
          },
          runningMode: "IMAGE",
          numPoses: 1
        });
        const segmenter = await ImageSegmenter.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: "./models/selfie_segmenter.tflite",
            delegate: "GPU"
          },
          runningMode: "IMAGE",
          outputCategoryMask: true,
        });
        if (isMounted) {
          poseLandmarkerRef.current = landmarker;
          segmenterRef.current = segmenter;
          setIsModelLoading(false);
        }
      } catch (err) {
        console.error("Failed to load local models:", err);
        if (isMounted) {
          setModelLoadError("Failed to load local vision models. Please refresh.");
          setIsModelLoading(false);
        }
      }
    };
    initModel();
    return () => { isMounted = false; };
  }, []);

  const addFilesToQueue = async (files: FileList | File[]) => {
    setIsUploading(true);
    setUploadProgress(0);
    setUploadStatusText("Analyzing files...");

    const newItems: FileItem[] = [];
    const fileArray = Array.from(files);

    // Pre-filter files to get only ZIPs and valid image extensions (handles Windows folder empty mime-type bug)
    const validFiles = fileArray.filter(file =>
      file.name.toLowerCase().endsWith('.zip') ||
      file.type.startsWith('image/') ||
      /\.(jpe?g|png|webp)$/i.test(file.name)
    );
    const totalValidFiles = validFiles.length;

    try {
      let processedCount = 0;

      for (const file of validFiles) {
        if (file.name.toLowerCase().endsWith('.zip')) {
          setUploadStatusText(`Reading ZIP archive: ${file.name}...`);
          await new Promise(r => setTimeout(r, 50)); // Allow UI to draw status

          const zip = await JSZip.loadAsync(file);
          const zipEntries = Object.values(zip.files);
          const imageEntries = zipEntries.filter(entry =>
            !entry.dir && entry.name.match(/\.(jpe?g|png|webp)$/i) && !entry.name.includes("__MACOSX")
          );

          const totalEntries = imageEntries.length;
          for (let j = 0; j < totalEntries; j++) {
            const entry = imageEntries[j];
            setUploadStatusText(`Extracting image ${j + 1} of ${totalEntries} from ${file.name}...`);
            setUploadProgress(Math.round(((j + 1) / totalEntries) * 100));

            const blob = await entry.async("blob");
            const itemId = Math.random().toString(36).substring(7);
            const name = entry.name.split("/").pop() || "image.png";

            // Save file Blob directly to browser disk storage (IndexedDB)
            await saveFile(itemId, blob);

            newItems.push({
              id: itemId,
              name: name,
              status: 'pending'
            });

            // Yield UI thread to keep app completely responsive
            if (j % 3 === 0) {
              await new Promise(r => setTimeout(r, 0));
            }
          }
        } else {
          processedCount++;
          setUploadStatusText(`Loading image ${processedCount} of ${totalValidFiles}: ${file.name}...`);
          setUploadProgress(Math.round((processedCount / totalValidFiles) * 100));

          const itemId = Math.random().toString(36).substring(7);
          await saveFile(itemId, file);

          newItems.push({
            id: itemId,
            name: file.name,
            status: 'pending'
          });

          await new Promise(r => setTimeout(r, 10)); // Yield to draw UI
        }
      }

      setQueue(prev => [...prev, ...newItems]);
    } catch (e) {
      console.error(e);
      setError("Failed to load files.");
    } finally {
      setIsUploading(false);
      setUploadProgress(0);
      setUploadStatusText("");
    }
  };

  const loadImage = (url: string): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Failed to load image"));
      img.src = url;
    });
  };

  const processSingleItem = async (item: FileItem): Promise<FileItem> => {
    let originalUrl = "";
    try {
      if (!poseLandmarkerRef.current || !segmenterRef.current) throw new Error("Models not loaded.");

      // Fetch the binary blob cache from IndexedDB
      const fileData = await getFile(item.id);
      if (!fileData) throw new Error("File not found in local disk cache.");

      const inputBlob = (processMode === 'both' && fileData.bgRemovedBlob) ? fileData.bgRemovedBlob : fileData.originalBlob;
      originalUrl = URL.createObjectURL(inputBlob);
      const img = await loadImage(originalUrl);
      const poseResult = poseLandmarkerRef.current.detect(img);
      if (!poseResult.landmarks || poseResult.landmarks.length === 0) throw new Error("Could not detect person.");

      const segmentResult = segmenterRef.current.segment(img);
      let trueHairTopY = poseResult.landmarks[0][0].y - 0.2;

      const tempCanvas = document.createElement("canvas");
      tempCanvas.width = img.naturalWidth;
      tempCanvas.height = img.naturalHeight;
      const ctxT = tempCanvas.getContext("2d", { willReadFrequently: true });

      if (ctxT) {
        ctxT.drawImage(img, 0, 0);
        const imgData = ctxT.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
        const data = imgData.data;
        const w = img.naturalWidth;
        const h = img.naturalHeight;

        const isTransparentBG = data[3] < 255 || data[(w - 1) * 4 + 3] < 255;

        if (isTransparentBG) {
          let foundAlphaTop = false;
          for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
              if (data[(y * w + x) * 4 + 3] > 10) {
                trueHairTopY = y / h;
                foundAlphaTop = true;
                break;
              }
            }
            if (foundAlphaTop) break;
          }
        } else if (segmentResult.categoryMask) {
          const mask = segmentResult.categoryMask;
          const maskData = mask.getAsUint8Array ? mask.getAsUint8Array() :
            (mask.getAsUint8ClampedArray ? mask.getAsUint8ClampedArray() : new Uint8Array());
          if (maskData && maskData.length > 0) {
            const mw = mask.width;
            const mh = mask.height;
            let foundMaskTop = false;
            for (let y = 0; y < mh; y++) {
              for (let x = 0; x < mw; x++) {
                if (maskData[y * mw + x] > 0) {
                  trueHairTopY = y / mh;
                  foundMaskTop = true;
                  break;
                }
              }
              if (foundMaskTop) break;
            }
          }
          if (typeof mask.close === 'function') mask.close();
        }
      }

      const landmarks = poseResult.landmarks[0];
      const canvas = canvasRef.current;
      if (!canvas) throw new Error("Internal canvas error.");
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Could not get canvas context");

      const width = img.naturalWidth;
      const height = img.naturalHeight;
      const leftShoulder = landmarks[11];
      const rightShoulder = landmarks[12];
      if (!leftShoulder || !rightShoulder) throw new Error("Shoulders not clearly visible.");

      const shoulderWidth = Math.abs(leftShoulder.x - rightShoulder.x);
      const xmin = rightShoulder.x - shoulderWidth * leftMargin;
      const xmax = leftShoulder.x + shoulderWidth * rightMargin;
      const ymax = Math.max(leftShoulder.y, rightShoulder.y) + shoulderWidth * bottomMargin;
      const ymin = trueHairTopY - (topMargin / height);

      const safeXMin = Math.max(0, xmin);
      const safeYMin = Math.max(0, ymin);
      const safeXMax = Math.min(1, xmax);
      const safeYMax = Math.min(1, ymax);

      const cropX = safeXMin * width;
      const cropY = safeYMin * height;
      const cropWidth = (safeXMax - safeXMin) * width;
      const cropHeight = (safeYMax - safeYMin) * height;

      if (cropWidth <= 0 || cropHeight <= 0) throw new Error("Invalid crop dimensions.");

      canvas.width = cropWidth;
      canvas.height = cropHeight;

      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, cropX, cropY, cropWidth, cropHeight, 0, 0, cropWidth, cropHeight);

      // Convert cropped canvas directly to binary Blob
      const croppedBlob = await new Promise<Blob | null>(resolve =>
        canvas.toBlob(b => resolve(b), "image/png")
      );

      if (croppedBlob) {
        // Save cropped binary result directly to disk storage (IndexedDB)
        await saveFile(item.id, fileData.originalBlob, croppedBlob, fileData.bgRemovedBlob);
      }

      const cropRectPercent = {
        x: safeXMin * 100,
        y: safeYMin * 100,
        width: (safeXMax - safeXMin) * 100,
        height: (safeYMax - safeYMin) * 100
      };

      return { ...item, status: 'success', cropRect: cropRectPercent };
    } catch (e: any) {
      return { ...item, status: 'error', errorMsg: e.message || "Processing failed" };
    } finally {
      if (originalUrl) {
        URL.revokeObjectURL(originalUrl);
      }
    }
  };

  const processQueue = async () => {
    const isResuming = isPaused;
    setIsProcessingQueue(true);
    setIsPaused(false);
    stopRequestedRef.current = false;

    const pendingItems = queue.filter(q => q.status === 'pending' || q.status === 'error');
    if (!isResuming) {
      setProcessingStats({ total: pendingItems.length, done: 0 });
    }

    let currentQueue = [...queue];

    // Mark all pending items as processing
    for (const item of pendingItems) {
      const idx = currentQueue.findIndex(q => q.id === item.id);
      if (idx !== -1) {
        currentQueue[idx] = { ...currentQueue[idx], status: 'processing' };
      }
    }
    setQueue([...currentQueue]);
    await new Promise(r => setTimeout(r, 20)); // UI yield

    let stoppedEarly = false;
    try {
      for (let i = 0; i < pendingItems.length; i++) {
        const item = pendingItems[i];

        if (stopRequestedRef.current) {
          stoppedEarly = true;
          const remaining = pendingItems.slice(i);
          setQueue(prev => prev.map(q => {
            if (remaining.some(r => r.id === q.id)) {
              return { ...q, status: 'pending' };
            }
            return q;
          }));
          break;
        }

        const index = currentQueue.findIndex(q => q.id === item.id);
        if (index === -1) continue;

        try {
          let hasBgRemoved = false;


          // Step 1: Remove background if processMode is 'bg' or 'both'
          if (processMode === 'bg' || processMode === 'both') {
            const fileData = await getFile(item.id);
            if (fileData) {
              const base64 = await blobToBase64(fileData.originalBlob);
              const response = await fetch("/api/remove-bg", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({
                  images: [{
                    id: item.id,
                    name: item.name,
                    base64
                  }]
                })
              });

              if (!response.ok) {
                throw new Error(`Background removal failed: ${response.statusText}`);
              }

              const result = await response.json();
              if (result.error) {
                throw new Error(result.error);
              }

              if (result.images && result.images.length > 0) {
                const bgRemovedBlob = base64ToBlob(result.images[0].base64);
                if (processMode === 'bg') {
                  // If background removal only, save as both bgRemovedBlob and resultBlob
                  await saveFile(item.id, fileData.originalBlob, bgRemovedBlob, bgRemovedBlob);
                  currentQueue[index] = { ...currentQueue[index], status: 'success' };
                  setQueue([...currentQueue]);
                  hasBgRemoved = true;
                } else {
                  // If both, save bgRemovedBlob and continue to cropping
                  await saveFile(item.id, fileData.originalBlob, undefined, bgRemovedBlob);
                  hasBgRemoved = true;
                }
              }
            }
          }

          // Step 2: Run cropping logic if processMode is 'crop' or 'both'
          if (processMode === 'crop' || (processMode === 'both' && hasBgRemoved)) {
            // Process the single item (MediaPipe detection & crop)
            const result = await processSingleItem(currentQueue[index]);
            currentQueue[index] = result;
            setQueue([...currentQueue]);
          }
        } catch (fileErr: any) {
          console.error(`Failed to process item ${item.name}:`, fileErr);
          currentQueue[index] = {
            ...currentQueue[index],
            status: 'error',
            errorMsg: fileErr.message || "Processing failed"
          };
          setQueue([...currentQueue]);
        }

        // Increment progress bar
        setProcessingStats(prev => ({ ...prev, done: prev.done + 1 }));
      }
    } catch (err) {
      console.error("Critical error in processQueue loop:", err);
    } finally {
      setIsProcessingQueue(false);
      setIsStopping(false);
      if (stoppedEarly) {
        setIsPaused(true);
      } else {
        setIsPaused(false);
      }
      stopRequestedRef.current = false;
    }
  };

  const removeFile = async (id: string, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (isProcessingQueue) return;
    setQueue(prev => prev.filter(item => item.id !== id));
    await deleteFile(id);
  };

  const clearQueue = async () => {
    if (isProcessingQueue) return;
    setQueue([]);
    setIsPaused(false);
    await clearAllFiles();
    localStorage.removeItem("smart_crop_queue");
  };

  const downloadAll = async () => {
    const successItems = queue.filter(item => item.status === 'success');
    if (successItems.length === 0) return;

    setDownloadTitle("Generating ZIP Archive");
    setIsDownloading(true);
    setDownloadProgress(0);
    setDownloadStatusText("Initializing compression...");
    await new Promise(r => setTimeout(r, 50)); // Allow UI to draw state

    try {
      const zip = new JSZip();

      // Pull binary result Blobs directly from disk cache instead of memory URL strings
      for (let i = 0; i < successItems.length; i++) {
        const item = successItems[i];
        const fileData = await getFile(item.id);
        if (fileData) {
          const blobToSave = downloadTarget === 'bgRemoved' && fileData.bgRemovedBlob
            ? fileData.bgRemovedBlob
            : fileData.resultBlob || fileData.originalBlob;
          if (blobToSave) {
            zip.file(item.name, blobToSave);
          }
        }

        if (i % 5 === 0) {
          setDownloadStatusText(`Adding file ${i + 1} of ${successItems.length}...`);
          await new Promise(r => setTimeout(r, 0)); // UI yield
        }
      }

      const content = await zip.generateAsync(
        { type: "blob" },
        (metadata) => {
          setDownloadProgress(Math.round(metadata.percent));
          if (metadata.currentFile) {
            setDownloadStatusText(`Compressing: ${metadata.currentFile}`);
          } else {
            setDownloadStatusText("Finalizing ZIP archive...");
          }
        }
      );

      setDownloadStatusText("Saving ZIP archive to folder...");
      await new Promise(r => setTimeout(r, 20)); // UI yield
      saveAs(content, "cropped-images.zip");
    } catch (e) {
      console.error("ZIP Generation failed:", e);
      setError("Failed to generate ZIP archive.");
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
      setDownloadStatusText("");
    }
  };

  const downloadItem = async (item: FileItem, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (item.status === 'success') {
      const fileData = await getFile(item.id);
      if (fileData) {
        const blobToSave = downloadTarget === 'bgRemoved' && fileData.bgRemovedBlob
          ? fileData.bgRemovedBlob
          : fileData.resultBlob || fileData.originalBlob;
        if (blobToSave) {
          saveAs(blobToSave, item.name);
        }
      }
    }
  };

  const saveToFolder = async () => {
    try {
      if (!('showDirectoryPicker' in window)) {
        alert("Your browser doesn't support writing to a folder directly. Please use Download Zip.");
        return;
      }
      const successItems = queue.filter(item => item.status === 'success');
      if (successItems.length === 0) return;

      const directoryHandle = await (window as any).showDirectoryPicker({
        mode: 'readwrite'
      });

      setDownloadTitle("Saving to Folder");
      setIsDownloading(true);
      setDownloadProgress(0);
      setDownloadStatusText("Preparing to write files...");
      await new Promise(r => setTimeout(r, 50));

      const total = successItems.length;
      for (let i = 0; i < total; i++) {
        const item = successItems[i];
        setDownloadStatusText(`Saving image ${i + 1} of ${total}: ${item.name}...`);
        setDownloadProgress(Math.round(((i + 1) / total) * 100));

        const fileData = await getFile(item.id);
        if (fileData) {
          const blobToSave = downloadTarget === 'bgRemoved' && fileData.bgRemovedBlob
            ? fileData.bgRemovedBlob
            : fileData.resultBlob || fileData.originalBlob;
          if (blobToSave) {
            const fileHandle = await directoryHandle.getFileHandle(item.name, { create: true });
            const writable = await fileHandle.createWritable();
            await writable.write(blobToSave);
            await writable.close();
          }
        }

        // Yield thread so progress UI can re-render nicely
        await new Promise(r => setTimeout(r, 20));
      }

      setDownloadStatusText("Folder export completed!");
      await new Promise(r => setTimeout(r, 500));
    } catch (err: any) {
      console.error("Save to folder failed:", err);
      if (err.name !== 'AbortError') {
        if (err.message && err.message.includes("Cross origin")) {
          setError("Direct folder save is restricted in the preview. Please use 'Download Zip' or open the app in a new tab.");
        } else {
          setError("Failed to save to folder.");
        }
      }
    } finally {
      setIsDownloading(false);
      setDownloadProgress(0);
      setDownloadStatusText("");
    }
  };

  const openEditor = (item: FileItem, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    if (isProcessingQueue) return;
    setEditingItem(item);
    if (item.cropRect) {
      setCrop({
        unit: '%',
        x: item.cropRect.x,
        y: item.cropRect.y,
        width: item.cropRect.width,
        height: item.cropRect.height
      });
    } else {
      setCrop({ unit: '%', x: 25, y: 25, width: 50, height: 50 });
    }
    setCompletedCrop(undefined);
  };

  const navigatePreview = (direction: 'prev' | 'next') => {
    if (!editingItem) return;
    const currentIndex = queue.findIndex(q => q.id === editingItem.id);
    if (currentIndex === -1) return;

    let newIndex = currentIndex;
    if (direction === 'prev' && currentIndex > 0) newIndex--;
    if (direction === 'next' && currentIndex < queue.length - 1) newIndex++;

    if (newIndex !== currentIndex) {
      openEditor(queue[newIndex]);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!editingItem) return;
      if (e.key === 'ArrowLeft') {
        navigatePreview('prev');
      } else if (e.key === 'ArrowRight') {
        navigatePreview('next');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [editingItem, queue]);

  // Auto-save crop adjustments in real-time as the user drags/resizes the crop box
  useEffect(() => {
    if (completedCrop && editingItem && editImageRef.current) {
      const activeCrop = completedCrop;
      const img = editImageRef.current;
      if (img.naturalWidth && img.naturalHeight && activeCrop.width > 0 && activeCrop.height > 0) {
        let sx, sy, sWidth, sHeight;

        if (activeCrop.unit === '%') {
          sx = (activeCrop.x / 100) * img.naturalWidth;
          sy = (activeCrop.y / 100) * img.naturalHeight;
          sWidth = (activeCrop.width / 100) * img.naturalWidth;
          sHeight = (activeCrop.height / 100) * img.naturalHeight;
        } else {
          const scaleX = img.naturalWidth / img.width;
          const scaleY = img.naturalHeight / img.height;
          sx = activeCrop.x * scaleX;
          sy = activeCrop.y * scaleY;
          sWidth = activeCrop.width * scaleX;
          sHeight = activeCrop.height * scaleY;
        }

        const runAutoSave = async () => {
          try {
            const tcanvas = document.createElement('canvas');
            const finalWidth = Math.max(1, Math.floor(sWidth));
            const finalHeight = Math.max(1, Math.floor(sHeight));
            const finalX = Math.floor(sx);
            const finalY = Math.floor(sy);

            tcanvas.width = finalWidth;
            tcanvas.height = finalHeight;
            const ctx = tcanvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, finalX, finalY, finalWidth, finalHeight, 0, 0, finalWidth, finalHeight);

              // Generate binary cropped Blob
              const croppedBlob = await new Promise<Blob | null>(resolve =>
                tcanvas.toBlob(b => resolve(b), "image/png")
              );

              const dbFile = await getFile(editingItem.id);
              if (croppedBlob && dbFile) {
                // Store result in local disk database
                await saveFile(editingItem.id, dbFile.originalBlob, croppedBlob, dbFile.bgRemovedBlob);
              }

              const newCropRect = {
                x: Math.max(0, (finalX / img.naturalWidth) * 100),
                y: Math.max(0, (finalY / img.naturalHeight) * 100),
                width: Math.min(100, (finalWidth / img.naturalWidth) * 100),
                height: Math.min(100, (finalHeight / img.naturalHeight) * 100)
              };

              setQueue(prev => prev.map(item => {
                if (item.id === editingItem.id) {
                  return {
                    ...item,
                    status: 'success',
                    cropRect: newCropRect
                  };
                }
                return item;
              }));
            }
          } catch (e) {
            console.error("Auto-crop save error:", e);
          }
        };

        runAutoSave();
      }
    }
  }, [completedCrop]);

  const applyManualCrop = async (shouldDownload: boolean = false) => {
    if (!editingItem || !editImageRef.current) {
      setEditingItem(null);
      return;
    }
    const img = editImageRef.current;
    if (!img.naturalWidth || !img.naturalHeight) return;

    // Fallback to crop if completedCrop isn't fully ready yet, but favor completedCrop
    const activeCrop = completedCrop || crop;
    if (!activeCrop) {
      setEditingItem(null);
      return;
    }

    let sx, sy, sWidth, sHeight;

    if (activeCrop.unit === '%') {
      sx = (activeCrop.x / 100) * img.naturalWidth;
      sy = (activeCrop.y / 100) * img.naturalHeight;
      sWidth = (activeCrop.width / 100) * img.naturalWidth;
      sHeight = (activeCrop.height / 100) * img.naturalHeight;
    } else {
      const scaleX = img.naturalWidth / img.width;
      const scaleY = img.naturalHeight / img.height;
      sx = activeCrop.x * scaleX;
      sy = activeCrop.y * scaleY;
      sWidth = activeCrop.width * scaleX;
      sHeight = activeCrop.height * scaleY;
    }

    if (sWidth <= 0 || sHeight <= 0) {
      setEditingItem(null);
      return;
    }

    try {
      const tcanvas = document.createElement('canvas');
      const finalWidth = Math.max(1, Math.floor(sWidth));
      const finalHeight = Math.max(1, Math.floor(sHeight));
      const finalX = Math.floor(sx);
      const finalY = Math.floor(sy);

      tcanvas.width = finalWidth;
      tcanvas.height = finalHeight;
      const ctx = tcanvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(img, finalX, finalY, finalWidth, finalHeight, 0, 0, finalWidth, finalHeight);

      // Convert cropped canvas directly to binary Blob
      const croppedBlob = await new Promise<Blob | null>(resolve =>
        tcanvas.toBlob(b => resolve(b), "image/png")
      );

      const dbFile = await getFile(editingItem.id);
      if (croppedBlob && dbFile) {
        await saveFile(editingItem.id, dbFile.originalBlob, croppedBlob, dbFile.bgRemovedBlob);
      }

      const newCropRect = {
        x: Math.max(0, (finalX / img.naturalWidth) * 100),
        y: Math.max(0, (finalY / img.naturalHeight) * 100),
        width: Math.min(100, (finalWidth / img.naturalWidth) * 100),
        height: Math.min(100, (finalHeight / img.naturalHeight) * 100)
      };

      setQueue(prev => prev.map(item => {
        if (item.id === editingItem.id) {
          return {
            ...item,
            status: 'success',
            cropRect: newCropRect
          };
        }
        return item;
      }));

      if (shouldDownload && croppedBlob) {
        saveAs(croppedBlob, editingItem.name);
      }
      setEditingItem(null);
    } catch (e) {
      console.error("Manual crop error:", e);
      setEditingItem(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) addFilesToQueue(e.dataTransfer.files);
  };

  const pendingCount = queue.filter(q => q.status === 'pending').length;
  const successCount = queue.filter(q => q.status === 'success').length;

  return (
    <div className={`min-h-screen flex flex-col font-sans transition-colors duration-300 ${isDarkMode ? 'bg-[#0B0F19] text-gray-100' : 'bg-[#FAFAFA] text-gray-900'} pb-32`} onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      <header className="px-8 py-6 flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className={`w-8 h-8 ${isDarkMode ? 'bg-indigo-600' : 'bg-gray-900'} text-white rounded-lg flex items-center justify-center shadow-sm`}>
            <Crop className="w-4 h-4" />
          </div>
          <h1 className={`text-lg font-medium tracking-tight ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>BG Remove and Cropping</h1>
        </div>

        <div className="flex items-center space-x-3">
          {/* Dark Mode Toggle */}
          <button
            onClick={() => setIsDarkMode(!isDarkMode)}
            className={`p-2 rounded-xl border transition-colors cursor-pointer ${isDarkMode ? 'bg-gray-800 border-gray-700 text-yellow-400 hover:bg-gray-700' : 'bg-white border-gray-200 text-gray-500 hover:bg-gray-50'}`}
            title={isDarkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {isModelLoading ? (
            <div className={`flex items-center space-x-2 text-xs font-medium px-3 py-1.5 rounded-full border shadow-sm ${isDarkMode ? 'text-gray-300 bg-[#151D30] border-gray-800' : 'text-gray-500 bg-white border-gray-100'}`}>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading Vision Engine...</span>
            </div>
          ) : modelLoadError ? (
            <div className={`text-xs font-medium px-3 py-1.5 rounded-full ${isDarkMode ? 'text-red-400 bg-red-950/30' : 'text-red-600 bg-red-50'}`}>{modelLoadError}</div>
          ) : (
            <div className={`flex items-center space-x-1.5 text-xs border px-3 py-1.5 rounded-full font-medium shadow-sm ${isDarkMode ? 'text-gray-300 bg-[#151D30] border-gray-800' : 'text-gray-700 bg-white border-gray-200'}`}>
              <div className="w-1.5 h-1.5 rounded-full bg-emerald-500"></div>
              <span>Engine Ready</span>
            </div>
          )}
        </div>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 flex flex-col">
        {queue.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center min-h-[60vh]">
            <div
              className={`p-12 rounded-[2rem] shadow-sm border w-full max-w-2xl text-center flex flex-col items-center justify-center transition-colors cursor-pointer group ${isDarkMode
                  ? 'bg-[#151D30] border-gray-800 hover:border-gray-700'
                  : 'bg-white border-gray-100 hover:border-gray-300'
                }`}
              onClick={() => fileInputRef.current?.click()}
            >
              <div className={`w-20 h-20 rounded-full flex items-center justify-center mb-6 group-hover:scale-110 transition-transform ${isDarkMode ? 'bg-gray-800' : 'bg-gray-50'
                }`}>
                <Upload className={`w-8 h-8 ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`} />
              </div>
              <h2 className={`text-2xl font-semibold tracking-tight mb-2 ${isDarkMode ? 'text-white' : 'text-gray-900'
                }`}>Drop your images here</h2>
              <p className={`text-sm max-w-md mx-auto mb-8 ${isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}>
                Upload individual images, a ZIP file, or an entire directory. All faces will be intelligently framed and cropped.
              </p>
              <div className="flex items-center justify-center gap-3">
                <button
                  onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }}
                  className={`px-6 py-2.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${isDarkMode ? 'bg-indigo-600 hover:bg-indigo-500 text-white shadow-md' : 'bg-gray-900 text-white hover:bg-gray-800 shadow-sm'
                    }`}
                >
                  Browse Files
                </button>
                <button
                  onClick={(e) => { e.stopPropagation(); folderInputRef.current?.click(); }}
                  className={`border px-6 py-2.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${isDarkMode
                      ? 'bg-gray-800 text-gray-300 border-gray-700 hover:bg-gray-750'
                      : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                    }`}
                >
                  Select Folder
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 mt-4">
            <AnimatePresence>
              {queue.map(item => (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.9 }}
                  key={item.id}
                  onClick={(e) => openEditor(item, e)}
                  className={`relative aspect-[3/4] rounded-2xl overflow-hidden group shadow-sm border cursor-pointer transition-colors animate-fade-in ${isDarkMode ? 'bg-[#151D30] border-gray-800 hover:border-gray-700' : 'bg-white border-gray-200 hover:border-gray-300'
                    }`}
                >
                  {/* Render using lazy loaded, RAM-friendly DbImage */}
                  <DbImage id={item.id} type={item.status === 'success' ? "result" : "original"} isDarkMode={isDarkMode} className="w-full h-full object-cover" />

                  {/* Overlay gradient */}
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex flex-col justify-end p-3">
                    <p className="text-white text-xs font-medium truncate" title={item.name}>{item.name}</p>
                    {item.status === 'error' && <p className="text-red-300 text-[10px] truncate" title={item.errorMsg}>{item.errorMsg}</p>}
                  </div>

                  {/* Action Buttons */}
                  <div className="absolute top-2 right-2 flex flex-col gap-1.5 opacity-0 group-hover:opacity-100 transition-all translate-x-2 group-hover:translate-x-0">
                    {item.status === 'success' && (
                      <button
                        onClick={(e) => downloadItem(item, e)}
                        className={`p-1.5 rounded-full shadow backdrop-blur transition-colors ${isDarkMode
                            ? 'bg-gray-800/90 text-gray-300 hover:text-emerald-400 hover:bg-gray-700'
                            : 'bg-white/90 text-gray-500 hover:text-emerald-600 hover:bg-white'
                          }`}
                        title="Download Image"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={(e) => removeFile(item.id, e)}
                      className={`p-1.5 rounded-full shadow backdrop-blur transition-colors disabled:opacity-50 ${isDarkMode
                          ? 'bg-gray-800/90 text-gray-300 hover:text-red-400 hover:bg-gray-700'
                          : 'bg-white/90 text-gray-500 hover:text-red-500 hover:bg-white'
                        }`}
                      disabled={isProcessingQueue}
                      title="Remove Image"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Status Badge */}
                  <div className="absolute top-2 left-2 flex flex-col gap-1">
                    {item.status === 'success' && (
                      <div className={`backdrop-blur rounded-full p-1 shadow-sm ${isDarkMode ? 'bg-gray-850/90 text-emerald-400' : 'bg-white/90 text-emerald-500'}`}>
                        <CheckCircle2 className="w-4 h-4" />
                      </div>
                    )}
                    {item.status === 'error' && (
                      <div className={`backdrop-blur rounded-full p-1 shadow-sm ${isDarkMode ? 'bg-gray-850/90 text-red-400' : 'bg-white/90 text-red-500'}`}>
                        <XCircle className="w-4 h-4" />
                      </div>
                    )}
                    {item.status === 'processing' && (
                      <div className={`backdrop-blur rounded-full p-1 shadow-sm ${isDarkMode ? 'bg-gray-850/90 text-indigo-400' : 'bg-white/90 text-gray-900'}`}>
                        <Loader2 className="w-4 h-4 animate-spin" />
                      </div>
                    )}

                  </div>
                </motion.div>
              ))}
            </AnimatePresence>

            {/* Add More block */}
            <button
              onClick={() => fileInputRef.current?.click()}
              className={`aspect-[3/4] rounded-2xl border-2 border-dashed flex flex-col items-center justify-center transition-colors cursor-pointer ${isDarkMode
                  ? 'border-gray-800 hover:border-gray-750 bg-gray-900/20 text-gray-500 hover:text-gray-300'
                  : 'border-gray-200 hover:border-gray-400 bg-gray-50/50 text-gray-400 hover:text-gray-600'
                }`}
              disabled={isProcessingQueue}
            >
              <Upload className="w-6 h-6 mb-2" />
              <span className="text-xs font-medium">Add More</span>
            </button>
          </div>
        )}
      </main>

      {/* Floating Toolbar */}
      {queue.length > 0 && (
        <div className="fixed bottom-8 inset-x-0 flex justify-center pointer-events-none z-50">
          <div className="relative pointer-events-auto">

            <div className={`backdrop-blur-xl border shadow-2xl rounded-2xl p-2 flex items-center space-x-2 transition-colors ${isDarkMode
                ? 'bg-[#151D30]/95 border-gray-800/80 shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]'
                : 'bg-white/90 border-gray-200/50 shadow-2xl'
              }`}>
              {/* Process Mode Selector */}
              <div className={`flex items-center border rounded-xl px-3 py-1.5 space-x-2 text-xs shadow-sm transition-colors ${isDarkMode ? 'bg-gray-850 border-gray-800 text-gray-300' : 'bg-gray-50 border-gray-100 text-gray-700'
                }`}>
                <span className={`font-semibold uppercase tracking-wider text-[10px] ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}>Mode</span>
                <select
                  value={processMode}
                  onChange={(e) => setProcessMode(e.target.value as 'crop' | 'bg' | 'both')}
                  disabled={isProcessingQueue}
                  className={`bg-transparent font-semibold focus:outline-none cursor-pointer border-none outline-none p-0 pr-1 transition-colors ${isDarkMode ? 'text-white bg-[#151D30]' : 'text-gray-900 bg-white'
                    }`}
                >
                  <option value="crop" className={isDarkMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}>Smart Crop Only</option>
                  <option value="bg" className={isDarkMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}>Background Remover Only</option>
                  <option value="both" className={isDarkMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}>BG Remove & Crop</option>
                </select>
              </div>



              {/* Download Option Selector */}
              {successCount > 0 && (
                <div className={`flex items-center border rounded-xl px-3 py-1.5 space-x-2 text-xs shadow-sm transition-colors ${isDarkMode
                    ? 'bg-emerald-950/30 border-emerald-900/35 text-emerald-300'
                    : 'bg-emerald-50/50 border-emerald-100 text-emerald-800'
                  }`}>
                  <span className="font-semibold text-emerald-500 uppercase tracking-wider text-[10px]">Download</span>
                  <select
                    value={downloadTarget}
                    onChange={(e) => setDownloadTarget(e.target.value as 'cropped' | 'bgRemoved')}
                    className={`bg-transparent font-semibold focus:outline-none cursor-pointer border-none outline-none p-0 pr-1 transition-colors ${isDarkMode ? 'text-emerald-300 bg-[#151D30]' : 'text-emerald-950 bg-white'
                      }`}
                  >
                    <option value="cropped" className={isDarkMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}>Cropped Result</option>
                    <option value="bgRemoved" className={isDarkMode ? 'bg-gray-900 text-white' : 'bg-white text-gray-900'}>BG Removed (Uncropped)</option>
                  </select>
                </div>
              )}

              <div className={`w-px h-6 mx-1 transition-colors ${isDarkMode ? 'bg-gray-800' : 'bg-gray-200'}`}></div>

              {isProcessingQueue || isPaused || isStopping ? (
                <div className={`relative overflow-hidden px-4 py-2.5 rounded-xl text-sm font-medium transition-colors flex items-center gap-3 min-w-[200px] justify-between shadow-inner ${isDarkMode ? 'bg-gray-900 border border-gray-800' : 'bg-gray-100 border border-gray-200'
                  }`}>
                  {/* Progress bar background */}
                  <div
                    className={`absolute left-0 top-0 bottom-0 transition-all duration-300 ease-out ${isDarkMode ? 'bg-indigo-500/20' : 'bg-indigo-600/15'
                      }`}
                    style={{ width: `${processingStats.total > 0 ? Math.round((processingStats.done / processingStats.total) * 100) : 0}%`, zIndex: 1 }}
                  ></div>

                  {/* Left part: Stats/Status */}
                  <span className={`relative flex items-center font-medium ${isDarkMode ? 'text-gray-200' : 'text-gray-800'}`} style={{ zIndex: 2 }}>
                    {isStopping ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin text-amber-500" />
                        Stopping...
                      </>
                    ) : isPaused ? (
                      <>
                        <Pause className="w-3.5 h-3.5 mr-2 text-amber-500" fill="currentColor" />
                        Paused ({processingStats.done}/{processingStats.total})
                      </>
                    ) : (
                      <>
                        <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin text-indigo-500" />
                        {processingStats.total > 0
                          ? `${Math.round((processingStats.done / processingStats.total) * 100)}% (${processingStats.done}/${processingStats.total})`
                          : "Processing..."}
                      </>
                    )}
                  </span>

                  {/* Right part: Control Buttons */}
                  <div className="flex items-center gap-1.5 relative" style={{ zIndex: 2 }}>
                    {isProcessingQueue && !isStopping && (
                      <button
                        onClick={() => {
                          stopRequestedRef.current = true;
                          setIsStopping(true);
                        }}
                        className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center ${isDarkMode
                            ? 'bg-gray-850 hover:bg-red-950/40 text-gray-300 hover:text-red-400 border border-gray-850'
                            : 'bg-white hover:bg-red-50 text-gray-700 hover:text-red-600 border border-gray-200'
                          }`}
                        title="Stop after current image finishes"
                      >
                        <div className="w-2.5 h-2.5 bg-current rounded-sm" />
                      </button>
                    )}
                    {isPaused && (
                      <>
                        <button
                          onClick={processQueue}
                          disabled={pendingCount === 0}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center disabled:opacity-50 ${isDarkMode
                              ? 'bg-indigo-600 text-white hover:bg-indigo-500 border border-indigo-700'
                              : 'bg-gray-900 text-white hover:bg-gray-800 border border-gray-900'
                            }`}
                          title="Resume"
                        >
                          <Play className="w-2.5 h-2.5" fill="currentColor" />
                        </button>
                        <button
                          onClick={() => {
                            setIsPaused(false);
                          }}
                          className={`p-1.5 rounded-lg transition-colors cursor-pointer flex items-center justify-center ${isDarkMode
                              ? 'bg-gray-800 text-gray-400 hover:text-white hover:bg-gray-750'
                              : 'bg-white text-gray-500 hover:text-gray-900 hover:bg-gray-50'
                            }`}
                          title="Cancel progress"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <button
                  onClick={processQueue}
                  disabled={isModelLoading || pendingCount === 0}
                  className={`relative overflow-hidden px-5 py-2.5 text-white rounded-xl text-sm font-medium transition-colors flex items-center min-w-[180px] justify-center cursor-pointer ${isDarkMode
                      ? 'bg-indigo-600 hover:bg-indigo-500 disabled:bg-gray-800 disabled:text-gray-500'
                      : 'bg-gray-900 hover:bg-gray-800 disabled:bg-gray-400'
                    }`}
                >
                  <Play className="w-4 h-4 mr-2" fill="currentColor" />
                  Process {pendingCount} Images
                </button>
              )}

              <div className={`w-px h-6 mx-1 transition-colors ${isDarkMode ? 'bg-gray-800' : 'bg-gray-200'}`}></div>

              <button
                onClick={downloadAll}
                disabled={successCount === 0 || isProcessingQueue}
                className={`p-2.5 rounded-xl transition-colors relative disabled:opacity-50 disabled:hover:bg-transparent cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-white hover:bg-gray-800' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                  }`}
                title="Download Results as ZIP"
              >
                <Download className="w-5 h-5" />
                {successCount > 0 && <span className="absolute top-1 right-1 w-2 h-2 bg-emerald-500 rounded-full"></span>}
              </button>
              <button
                onClick={saveToFolder}
                disabled={successCount === 0 || isProcessingQueue}
                className={`p-2.5 rounded-xl transition-colors disabled:opacity-50 disabled:hover:bg-transparent cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-white hover:bg-gray-800' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'
                  }`}
                title="Save automatically to Folder"
              >
                <FolderDown className="w-5 h-5" />
              </button>
              <button
                className={`p-2.5 rounded-xl transition-colors disabled:opacity-50 cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-red-400 hover:bg-red-950/30' : 'text-gray-600 hover:text-red-600 hover:bg-red-50'
                  }`}
                onClick={clearQueue}
                disabled={isProcessingQueue}
                title="Clear All"
              >
                <Trash2 className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      )}

      <input type="file" ref={fileInputRef} className="hidden" accept="image/*,.zip" multiple onChange={(e) => {
        if (e.target.files) addFilesToQueue(e.target.files);
        e.target.value = '';
      }} />
      <input type="file" ref={folderInputRef} className="hidden" multiple {...{ webkitdirectory: "", directory: "" } as any} onChange={(e) => {
        if (e.target.files) addFilesToQueue(e.target.files);
        e.target.value = '';
      }} />
      <canvas ref={canvasRef} className="hidden" />

      {/* Modal for manual cropping */}
      <AnimatePresence>
        {editingItem && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
            onClick={() => setEditingItem(null)}
          >
            <motion.div
              initial={{ scale: 0.95 }} animate={{ scale: 1 }} exit={{ scale: 0.95 }}
              onClick={e => e.stopPropagation()}
              className={`rounded-2xl shadow-2xl overflow-hidden max-w-4xl w-full max-h-[90vh] flex flex-col border transition-colors ${isDarkMode ? 'bg-[#0B0F19] border-gray-800' : 'bg-white border-transparent'
                }`}
            >
              <div className={`px-6 py-4 border-b flex items-center justify-between transition-colors ${isDarkMode ? 'border-gray-800' : 'border-gray-100'
                }`}>
                <h2 className={`text-lg font-semibold transition-colors ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>Crop Image - {editingItem.name}</h2>
                <button onClick={() => setEditingItem(null)} className={`p-2 rounded-full transition-colors cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-gray-250 bg-gray-800 hover:bg-gray-700' : 'text-gray-400 hover:text-gray-600 bg-gray-50 hover:bg-gray-100'
                  }`}>
                  <XCircle className="w-5 h-5" />
                </button>
              </div>

              <div className={`flex-1 overflow-auto p-4 flex items-center justify-center min-h-[50vh] transition-colors ${isDarkMode ? 'bg-slate-950/60' : 'bg-gray-50'
                }`}>
                <ReactCrop
                  crop={crop}
                  onChange={(_, percentCrop) => setCrop(percentCrop)}
                  onComplete={(_, percentCrop) => setCompletedCrop(percentCrop)}
                  className="max-h-[70vh] max-w-full"
                >
                  {/* Load edit target image from local state when loaded */}
                  {editImageSrc ? (
                    <img
                      ref={editImageRef}
                      src={editImageSrc}
                      crossOrigin="anonymous"
                      alt="Crop target"
                      className={`max-h-[70vh] max-w-full w-auto block shadow-sm rounded transition-colors ${isDarkMode ? 'bg-gray-900 border border-gray-800' : 'bg-white'
                        }`}
                    />
                  ) : (
                    <div className={`flex flex-col items-center justify-center w-64 h-64 font-medium space-y-2 transition-colors ${isDarkMode ? 'text-gray-400' : 'text-gray-500'
                      }`}>
                      <Loader2 className="w-8 h-8 text-indigo-600 animate-spin" />
                      <span className="text-xs">Loading image from local cache...</span>
                    </div>
                  )}
                </ReactCrop>
              </div>

              <div className={`px-6 py-4 border-t flex items-center justify-between transition-colors ${isDarkMode ? 'border-gray-800 bg-[#0B0F19]' : 'border-gray-100 bg-white'
                }`}>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => navigatePreview('prev')}
                    disabled={!editingItem || queue.findIndex(q => q.id === editingItem.id) === 0}
                    className={`p-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700' : 'text-gray-500 hover:text-gray-900 bg-gray-50 hover:bg-gray-100'
                      }`}
                    title="Previous Image"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    onClick={() => navigatePreview('next')}
                    disabled={!editingItem || queue.findIndex(q => q.id === editingItem.id) === queue.length - 1}
                    className={`p-2 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${isDarkMode ? 'text-gray-400 hover:text-white bg-gray-800 hover:bg-gray-700' : 'text-gray-500 hover:text-gray-900 bg-gray-50 hover:bg-gray-100'
                      }`}
                    title="Next Image"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    onClick={() => setEditingItem(null)}
                    className={`px-5 py-2.5 text-sm font-medium rounded-xl transition-colors shadow-sm cursor-pointer ${isDarkMode ? 'bg-gray-800 text-white hover:bg-gray-750 border border-gray-700' : 'bg-gray-900 text-white hover:bg-gray-800'
                      }`}
                  >
                    Done
                  </button>
                  <button
                    onClick={() => applyManualCrop(true)}
                    className="px-5 py-2.5 text-sm font-medium text-white bg-indigo-600 rounded-xl hover:bg-indigo-500 transition-colors flex items-center shadow-sm cursor-pointer"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Save & Download
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal for file upload progress */}
      <AnimatePresence>
        {isUploading && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 10 }}
              className={`rounded-3xl shadow-2xl p-8 max-w-md w-full border flex flex-col items-center text-center transition-colors ${isDarkMode ? 'bg-[#151D30] border-gray-800 shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]' : 'bg-white border-gray-100 shadow-2xl'
                }`}
            >
              <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-6 shadow-inner transition-colors ${isDarkMode ? 'bg-indigo-950/50 text-indigo-400' : 'bg-indigo-50 text-indigo-600'
                }`}>
                <Loader2 className="w-8 h-8 animate-spin" />
              </div>

              <h3 className={`text-lg font-semibold mb-1 transition-colors ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>Processing Files</h3>
              <p className={`text-sm mb-6 max-w-xs h-10 flex items-center justify-center overflow-hidden text-center transition-colors ${isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}>{uploadStatusText}</p>

              <div className={`w-full h-2.5 rounded-full overflow-hidden mb-4 relative transition-colors ${isDarkMode ? 'bg-gray-850' : 'bg-gray-100'
                }`}>
                <motion.div
                  className="bg-indigo-600 h-full rounded-full"
                  initial={{ width: 0 }}
                  animate={{ width: `${uploadProgress}%` }}
                  transition={{ duration: 0.1 }}
                />
              </div>

              <span className={`text-sm font-semibold px-3 py-1 rounded-full transition-colors ${isDarkMode ? 'text-indigo-400 bg-indigo-950/50' : 'text-indigo-600 bg-indigo-50'
                }`}>{uploadProgress}%</span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modal for file download progress */}
      <AnimatePresence>
        {isDownloading && (
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
          >
            <motion.div
              initial={{ scale: 0.95, y: 10 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 10 }}
              className={`rounded-3xl shadow-2xl p-8 max-w-md w-full border flex flex-col items-center text-center transition-colors ${isDarkMode ? 'bg-[#151D30] border-gray-800 shadow-[0_25px_50px_-12px_rgba(0,0,0,0.5)]' : 'bg-white border-gray-100 shadow-2xl'
                }`}
            >
              <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-6 shadow-inner transition-colors ${isDarkMode ? 'bg-indigo-950/50 text-indigo-400' : 'bg-indigo-50 text-indigo-600'
                }`}>
                <FolderDown className="w-8 h-8 animate-pulse" />
              </div>

              <h3 className={`text-lg font-semibold mb-1 transition-colors ${isDarkMode ? 'text-white' : 'text-gray-900'}`}>{downloadTitle}</h3>
              <p className={`text-sm mb-6 max-w-xs h-10 flex items-center justify-center overflow-hidden text-center leading-relaxed transition-colors ${isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}>{downloadStatusText}</p>

              <div className={`w-full h-2.5 rounded-full overflow-hidden mb-4 relative transition-colors ${isDarkMode ? 'bg-gray-850' : 'bg-gray-100'
                }`}>
                <motion.div
                  className="bg-indigo-600 h-full rounded-full"
                  initial={{ width: 0 }}
                  animate={{ width: `${downloadProgress}%` }}
                  transition={{ duration: 0.1 }}
                />
              </div>

              <span className={`text-sm font-semibold px-3 py-1 rounded-full transition-colors ${isDarkMode ? 'text-indigo-400 bg-indigo-950/50' : 'text-indigo-600 bg-indigo-50'
                }`}>{downloadProgress}%</span>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
