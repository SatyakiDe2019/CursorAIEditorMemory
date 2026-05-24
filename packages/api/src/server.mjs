/**
 * Node bridge: watches graph.json and proxies to Python API when available.
 */
import cors from "cors";
import express from "express";
import chokidar from "chokidar";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const PORT = Number(process.env.INBUILT_MEMORY_PORT || 9478);
const PYTHON_API = process.env.INBUILT_MEMORY_PYTHON_API || "http://127.0.0.1:9477";

let workspace = path.resolve(process.env.INBUILT_MEMORY_WORKSPACE || process.cwd());
const graphCache = new Map();

const WEB_DIST = process.env.INBUILT_MEMORY_WEB_DIST || "";
const app = express();
const api = express.Router();
app.use(cors());
app.use(express.json({ limit: "10mb" }));

function graphsDir() {
  return path.join(workspace, ".inbuilt-memory", "graphs");
}

/** Thread ids from disk, excluding macOS AppleDouble `._*` junk files. */
function listThreadIdsFromDisk() {
  const dir = path.join(workspace, ".inbuilt-memory", "threads");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json") && !f.startsWith("._"))
    .map((f) => f.replace(/\.json$/, ""))
    .filter((id) => id.length > 0);
}

function loadGraphFromDisk(threadId) {
  const p = path.join(graphsDir(), threadId, "graph.json");
  if (!fs.existsSync(p)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(p, "utf-8"));
    graphCache.set(threadId, data);
    return data;
  } catch (err) {
    console.warn(`[inbuilt-memory] Skipping corrupt graph.json for ${threadId}:`, err.message);
    return null;
  }
}

async function pythonFetch(pathname, options = {}) {
  const res = await fetch(`${PYTHON_API}${pathname}`, options);
  if (!res.ok) throw new Error(`Python API ${res.status}`);
  return res.json();
}

api.get("/", (_req, res) => {
  const dashboard =
    WEB_DIST && fs.existsSync(WEB_DIST)
      ? `http://127.0.0.1:${PORT}/dashboard`
      : "http://localhost:5173";
  res.json({
    service: "InbuiltMemory API",
    ok: true,
    workspace,
    dashboard,
    endpoints: {
      health: "/health",
      threads: "/threads",
      graph: "/threads/:id/graph",
      versions: "/threads/:id/versions",
      compare: "/threads/:id/versions/compare?file=&left=&right=",
      versionFile: "/threads/:id/versions/:versionId/file?file=",
      enhancementPrompt: "/threads/:id/enhancement-prompt",
    },
  });
});

api.get("/health", (_req, res) => {
  res.json({ ok: true, workspace, pythonApi: PYTHON_API });
});

api.post("/configure", (req, res) => {
  workspace = path.resolve(req.body.workspace || workspace);
  fs.mkdirSync(path.join(workspace, ".inbuilt-memory"), { recursive: true });
  fetch(`${PYTHON_API}/configure`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace }),
  }).catch(() => {});
  res.json({ workspace });
});

api.get("/threads", async (_req, res) => {
  try {
    const threads = await pythonFetch("/threads");
    const ids = Array.isArray(threads) ? threads : [];
    return res.json(ids.filter((id) => typeof id === "string" && !id.startsWith("._")));
  } catch {
    try {
      return res.json(listThreadIdsFromDisk());
    } catch (err) {
      console.error("[inbuilt-memory] /threads disk fallback failed:", err);
      return res.status(500).json({
        error: "Could not list threads from disk",
        detail: err.message,
      });
    }
  }
});

api.get("/threads/:id/graph", async (req, res) => {
  const { id } = req.params;
  try {
    const data = await pythonFetch(`/threads/${id}/graph`);
    graphCache.set(id, data);
    return res.json(data);
  } catch {
    const data = loadGraphFromDisk(id);
    if (!data) return res.status(404).json({ error: "Graph not found" });
    res.json(data);
  }
});

api.post("/threads/:id/events", async (req, res) => {
  const { id } = req.params;
  try {
    const data = await pythonFetch(`/threads/${id}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thread_id: id, ...req.body }),
    });
    return res.json(data);
  } catch {
    res.status(503).json({ error: "Python API unavailable; use VS Code extension capture." });
  }
});

api.get("/threads/:id/versions", async (req, res) => {
  const { id } = req.params;
  try {
    return res.json(await pythonFetch(`/threads/${id}/versions`));
  } catch {
    const versions = loadVersionsFromDisk(id);
    return res.json({ versions });
  }
});

api.get("/threads/:id/versions/compare", async (req, res) => {
  const { id } = req.params;
  const { a, b, file } = req.query;
  if (!a || !b || !file) {
    return res.status(400).json({ error: "Query params a, b, and file are required" });
  }
  const q = new URLSearchParams({ a: String(a), b: String(b), file: String(file) }).toString();
  try {
    return res.json(await pythonFetch(`/threads/${id}/versions/compare?${q}`));
  } catch {
    const data = compareVersionsFromDisk(id, String(a), String(b), String(file));
    if (!data) {
      return res.status(404).json({ error: `Could not read ${file} for selected versions` });
    }
    return res.json(data);
  }
});

function versionsDir(threadId) {
  return path.join(workspace, ".inbuilt-memory", "versions", threadId);
}

function loadVersionsFromDisk(threadId) {
  const threadDir = versionsDir(threadId);
  if (!fs.existsSync(threadDir)) return [];

  const byId = new Map();

  const indexPath = path.join(threadDir, "index.json");
  if (fs.existsSync(indexPath)) {
    try {
      const index = JSON.parse(fs.readFileSync(indexPath, "utf-8"));
      for (const entry of index.versions || []) {
        if (entry?.id) byId.set(entry.id, { ...entry });
      }
    } catch {
      /* ignore corrupt index */
    }
  }

  for (const name of fs.readdirSync(threadDir)) {
    if (name.startsWith(".")) continue;
    const bundleDir = path.join(threadDir, name);
    let stat;
    try {
      stat = fs.statSync(bundleDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;

    const manifestPath = path.join(bundleDir, "manifest.json");
    if (!fs.existsSync(manifestPath)) continue;

    try {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf-8"));
      const vid = String(manifest.version_id || name);
      const merged = { ...(byId.get(vid) || {}) };
      merged.id = vid;
      merged.created_at = manifest.created_at || merged.created_at || "";
      merged.generation_id = manifest.generation_id ?? merged.generation_id;
      merged.source = manifest.source || merged.source || "disk";
      const files = [...(merged.files || [])];
      for (const rel of manifest.files || []) {
        if (!files.includes(rel)) files.push(rel);
      }
      merged.files = files;
      merged.versioned_names = {
        ...(merged.versioned_names || {}),
        ...(manifest.versioned_names || {}),
      };
      byId.set(vid, merged);
    } catch {
      /* ignore corrupt manifest */
    }
  }

  return Array.from(byId.values()).sort((a, b) =>
    String(a.created_at || a.id).localeCompare(String(b.created_at || b.id)),
  );
}

function readVersionFileFromDisk(threadId, versionId, fileRel) {
  const filePath = path.join(versionsDir(threadId), versionId, "files", fileRel);
  if (!fs.existsSync(filePath)) return null;
  return fs.readFileSync(filePath, "utf-8");
}

function compareVersionsFromDisk(threadId, versionA, versionB, fileRel) {
  const left = readVersionFileFromDisk(threadId, versionA, fileRel);
  const right = readVersionFileFromDisk(threadId, versionB, fileRel);
  if (left == null || right == null) return null;
  return {
    file: fileRel,
    left: { version_id: versionA, content: left },
    right: { version_id: versionB, content: right },
  };
}

api.get("/threads/:id/versions/:versionId/file", async (req, res) => {
  const { id, versionId } = req.params;
  const fileRel = req.query.path;
  if (!fileRel || typeof fileRel !== "string") {
    return res.status(400).json({ error: "path query parameter required" });
  }
  try {
    const q = new URLSearchParams({ path: fileRel }).toString();
    return res.json(
      await pythonFetch(`/threads/${id}/versions/${encodeURIComponent(versionId)}/file?${q}`),
    );
  } catch {
    const content = readVersionFileFromDisk(id, versionId, fileRel);
    if (content == null) {
      return res.status(404).json({ error: `File not found: ${fileRel} in ${versionId}` });
    }
    return res.json({ file: fileRel, version_id: versionId, content });
  }
});

api.get("/threads/:id/enhancement-prompt", async (req, res) => {
  try {
    const data = await pythonFetch(`/threads/${req.params.id}/enhancement-prompt`);
    return res.json(data);
  } catch {
    const report = path.join(graphsDir(), req.params.id, "GRAPH_REPORT.md");
    if (fs.existsSync(report)) {
      return res.json({ prompt: fs.readFileSync(report, "utf-8") });
    }
    res.status(404).json({ error: "Not found" });
  }
});

// Watch graph files for live UI updates
const watcher = chokidar.watch(path.join(workspace, ".inbuilt-memory", "graphs", "**", "graph.json"), {
  ignoreInitial: true,
  persistent: true,
});

watcher.on("change", (filePath) => {
  const parts = filePath.split(path.sep);
  const idx = parts.indexOf("graphs");
  if (idx >= 0 && parts[idx + 1]) {
    const threadId = parts[idx + 1];
    loadGraphFromDisk(threadId);
  }
});

app.use(api);
app.use("/api", api);

if (WEB_DIST && fs.existsSync(WEB_DIST)) {
  app.use("/dashboard", express.static(WEB_DIST, { index: "index.html" }));
  app.get(["/dashboard", "/dashboard/*"], (_req, res) => {
    res.sendFile(path.join(WEB_DIST, "index.html"));
  });
  app.get("/", (_req, res) => res.redirect("/dashboard"));
}

app.use((err, _req, res, _next) => {
  console.error("[inbuilt-memory] API error:", err);
  res.status(500).json({ error: err.message || "Internal server error" });
});

app.listen(PORT, () => {
  console.log(`InbuiltMemory Node API http://127.0.0.1:${PORT} (workspace: ${workspace})`);
  fetch(`${PYTHON_API}/configure`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspace }),
  }).catch(() => {});
});

export function spawnPythonApi(ws) {
  const py = path.join(REPO_ROOT, "python");
  const venvPython = path.join(REPO_ROOT, ".venv", "bin", "python");
  const python = fs.existsSync(venvPython) ? venvPython : "python3";
  return spawn(
    python,
    ["-m", "inbuilt_memory.cli", "serve", "-w", ws, "--port", "9477"],
    { cwd: py, env: { ...process.env, PYTHONPATH: py }, stdio: "inherit" },
  );
}
