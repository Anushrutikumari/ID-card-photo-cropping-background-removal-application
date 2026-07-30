const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const models = [
  {
    url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task',
    name: 'pose_landmarker_lite.task'
  },
  {
    url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite',
    name: 'selfie_segmenter.tflite'
  }
];

// Models stored directly in bg_remover/model/ (used by the Python backend)
const bgRemoverModels = [
  {
    url: 'https://huggingface.co/facefusion/models-3.0.0/resolve/main/gfpgan_1.4.onnx',
    name: 'gfpgan_1.4.onnx',
    sizeMB: 340
  }
];

/**
 * Downloads a file from a URL to dest.
 * Follows HTTP/HTTPS redirects automatically (needed for GitHub releases).
 */
function downloadFile(url, dest, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (redirectCount > 10) {
      reject(new Error('Too many redirects'));
      return;
    }

    const parsedUrl = new URL(url);
    const protocol = parsedUrl.protocol === 'https:' ? https : http;

    const file = fs.createWriteStream(dest);
    const request = protocol.get(url, (response) => {
      // Follow redirects (301, 302, 307, 308)
      if ([301, 302, 307, 308].includes(response.statusCode)) {
        file.close();
        fs.unlink(dest, () => {});
        const redirectUrl = response.headers.location;
        if (!redirectUrl) {
          reject(new Error(`Redirect with no Location header from ${url}`));
          return;
        }
        resolve(downloadFile(redirectUrl, dest, redirectCount + 1));
        return;
      }

      if (response.statusCode !== 200) {
        file.close();
        fs.unlink(dest, () => {});
        reject(new Error(`Failed to download ${url}: HTTP ${response.statusCode}`));
        return;
      }

      response.pipe(file);
      file.on('finish', () => {
        file.close();
        resolve();
      });
    });

    request.on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });

    file.on('error', (err) => {
      fs.unlink(dest, () => {});
      reject(err);
    });
  });
}

async function main() {
  const publicDir = path.join(__dirname, 'public');
  const modelsDir = path.join(publicDir, 'models');
  const wasmDir = path.join(publicDir, 'wasm');
  const bgRemoverModelDir = path.join(__dirname, 'bg_remover', 'model');

  // Create directories if they do not exist
  console.log('Creating directories...');
  fs.mkdirSync(modelsDir, { recursive: true });
  fs.mkdirSync(wasmDir, { recursive: true });
  fs.mkdirSync(bgRemoverModelDir, { recursive: true });

  // Copy WASM files from node_modules
  console.log('Copying MediaPipe WebAssembly files from node_modules...');
  const srcWasmDir = path.join(__dirname, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
  if (fs.existsSync(srcWasmDir)) {
    const files = fs.readdirSync(srcWasmDir);
    for (const file of files) {
      const srcFile = path.join(srcWasmDir, file);
      const destFile = path.join(wasmDir, file);
      fs.copyFileSync(srcFile, destFile);
      console.log(`Copied ${file}`);
    }
  } else {
    console.error('Error: node_modules/@mediapipe/tasks-vision/wasm does not exist. Please run npm install first.');
    process.exit(1);
  }

  // Download MediaPipe model files → public/models/
  console.log('\nDownloading MediaPipe models → public/models/...');
  for (const model of models) {
    const destPath = path.join(modelsDir, model.name);
    if (fs.existsSync(destPath)) {
      console.log(`  [skip] ${model.name} already exists.`);
      continue;
    }
    console.log(`  Downloading ${model.name}...`);
    try {
      await downloadFile(model.url, destPath);
      console.log(`  ✓ ${model.name}`);
    } catch (err) {
      console.error(`  ✗ Error downloading ${model.name}:`, err.message);
      process.exit(1);
    }
  }

  // Download Python backend models → bg_remover/model/
  console.log('\nDownloading backend AI models → bg_remover/model/...');
  for (const model of bgRemoverModels) {
    const destPath = path.join(bgRemoverModelDir, model.name);
    if (fs.existsSync(destPath)) {
      const sizeMB = (fs.statSync(destPath).size / 1024 / 1024).toFixed(1);
      console.log(`  [skip] ${model.name} already exists (${sizeMB} MB).`);
      continue;
    }
    console.log(`  Downloading ${model.name} (~${model.sizeMB} MB) — this may take a minute...`);
    try {
      await downloadFile(model.url, destPath);
      const sizeMB = (fs.statSync(destPath).size / 1024 / 1024).toFixed(1);
      console.log(`  ✓ ${model.name} (${sizeMB} MB saved to bg_remover/model/)`);
    } catch (err) {
      console.error(`  ✗ Error downloading ${model.name}:`, err.message);
      process.exit(1);
    }
  }

  console.log('\n✅ All offline assets bundled successfully!');
}

main().catch(console.error);
