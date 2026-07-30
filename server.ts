import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { spawn } from "child_process";
import fs from "fs";
import { fileURLToPath } from "url";

// Safe __dirname fallback for ESM/CJS compatibility
const _dirname = typeof __dirname !== "undefined"
  ? __dirname
  : path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const app = express();
  const PORT = parseInt(process.env.PORT || "3000", 10);

  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // Resolve project root directory reliably in both development and production (even when running under PM2)
  const isProd = fs.existsSync(path.join(_dirname, "server.cjs")) || _dirname.endsWith("dist");
  const projectRootDir = isProd ? path.resolve(_dirname, "..") : _dirname;

  // Spawn the FastAPI process on startup
  const bgRemoverDir = path.join(projectRootDir, "bg_remover");
  let pythonCmd = "python";
  const venvPythonWin = path.join(bgRemoverDir, ".venv", "Scripts", "python.exe");ll
  const venvPythonUnix = path.join(bgRemoverDir, ".venv", "bin", "python");

  if (fs.existsSync(venvPythonWin)) {
    pythonCmd = venvPythonWin;
  } else if (fs.existsSync(venvPythonUnix)) {
    pythonCmd = venvPythonUnix;
  }

  const pythonScript = path.join(bgRemoverDir, "server.py");
  console.log(`[Server] Spawning FastAPI server: ${pythonCmd} -u ${pythonScript}`);
  
  const fastapiProcess = spawn(pythonCmd, ["-u", pythonScript], { 
    cwd: bgRemoverDir,
    stdio: ["ignore", "pipe", "pipe"]
  });

  fastapiProcess.stdout.on("data", (data) => {
    const lines = data.toString().split("\n");
    for (const line of lines) {
      const cleanLine = line.trim();
      if (cleanLine) {
        console.log(`[FastAPI] ${cleanLine}`);
      }
    }
  });

  fastapiProcess.stderr.on("data", (data) => {
    const lines = data.toString().split("\n");
    for (const line of lines) {
      const cleanLine = line.trim();
      if (cleanLine) {
        console.log(`[FastAPI] ${cleanLine}`);
      }
    }
  });

  // Ensure python process dies when Node.js dies
  const cleanup = () => {
    if (fastapiProcess) {
      console.log("[Server] Stopping FastAPI background service...");
      fastapiProcess.kill();
    }
  };

  process.on("exit", cleanup);
  process.on("SIGINT", () => {
    cleanup();
    process.exit();
  });
  process.on("SIGTERM", () => {
    cleanup();
    process.exit();
  });

  // API Route for background removal using persistent Python FastAPI server
  app.post("/api/remove-bg", async (req, res) => {
    const { images } = req.body;
    if (!images || !Array.isArray(images)) {
      return res.status(400).json({ error: "Invalid request format. Must contain 'images' array." });
    }

    console.log(`[Server] Proxying background removal request for ${images.length} images to FastAPI.`);

    try {
      const response = await fetch("http://127.0.0.1:8000/remove-bg", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ images })
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`[Server] FastAPI error response: ${errorText}`);
        return res.status(500).json({ error: "FastAPI server background removal failed" });
      }

      const data = await response.json();
      res.json(data);
    } catch (e: any) {
      console.error("[Server] Error connecting to FastAPI:", e);
      res.status(500).json({ error: "Failed to communicate with background removal service. Ensure it has started." });
    }
  });




  // Vite middleware for development
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(projectRootDir, "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
