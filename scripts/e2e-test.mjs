#!/usr/bin/env node
/**
 * End-to-end test: Python pipeline -> graph.json -> Node API -> validation
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const FIXTURE = path.join(ROOT, "fixtures", "sample-thread.json");
const TMP = path.join(ROOT, ".e2e-tmp");

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf-8", cwd: ROOT, ...opts });
  if (r.status !== 0) {
    console.error(r.stderr || r.stdout);
    process.exit(1);
  }
  return r.stdout.trim();
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  console.log("E2E: InbuiltMemory");

  fs.rmSync(TMP, { recursive: true, force: true });
  fs.mkdirSync(TMP, { recursive: true });

  const tmpVenv = "/tmp/inbuilt-memory-venv/bin/python";
  const venvPy = path.join(ROOT, ".venv", "bin", "python");
  const python = fs.existsSync(tmpVenv)
    ? tmpVenv
    : fs.existsSync(venvPy)
      ? venvPy
      : "python3";
  const pyDir = path.join(ROOT, "python");

  run(python, ["-m", "pip", "install", "-e", pyDir], {
    env: { ...process.env, PYTHONPATH: pyDir },
  });

  run(python, ["-m", "inbuilt_memory.cli", "-w", TMP, "init"], {
    env: { ...process.env, PYTHONPATH: pyDir },
  });

  run(python, ["-m", "inbuilt_memory.cli", "-w", TMP, "import", FIXTURE], {
    env: { ...process.env, PYTHONPATH: pyDir },
  });

  const threadId = JSON.parse(fs.readFileSync(FIXTURE, "utf-8")).thread_id;
  const graphPath = path.join(TMP, ".inbuilt-memory", "graphs", threadId, "graph.json");
  if (!fs.existsSync(graphPath)) {
    console.error("FAIL: graph.json not created", graphPath);
    process.exit(1);
  }
  const graph = JSON.parse(fs.readFileSync(graphPath, "utf-8"));
  const kinds = new Set(graph.nodes.map((n) => n.node_type));
  const required = ["prompt", "enhancement", "constraint", "issue"];
  for (const k of required) {
    if (!kinds.has(k)) {
      console.error(`FAIL: missing node type ${k}`);
      process.exit(1);
    }
  }
  console.log("OK: graph.json has required node types");

  const prompt = run(python, ["-m", "inbuilt_memory.cli", "-w", TMP, "prompt", threadId], {
    env: { ...process.env, PYTHONPATH: pyDir },
  });
  if (!prompt.includes("Enhancement requests") && !prompt.includes("enhancement")) {
    console.error("FAIL: enhancement prompt missing context");
    process.exit(1);
  }
  console.log("OK: enhancement prompt generated");

  // Start Python API
  const api = spawn(
    python,
    ["-m", "inbuilt_memory.cli", "-w", TMP, "serve", "--port", "19477"],
    { env: { ...process.env, PYTHONPATH: pyDir }, stdio: "ignore" },
  );
  await sleep(1500);

  try {
    const health = await fetch("http://127.0.0.1:19477/health");
    if (!health.ok) throw new Error("health failed");
    const gRes = await fetch(`http://127.0.0.1:19477/threads/${threadId}/graph`);
    if (!gRes.ok) throw new Error("graph API failed");
    const g = await gRes.json();
    if (!g.nodes?.length) throw new Error("empty graph from API");
    console.log("OK: Python API serves graph");
  } finally {
    api.kill();
  }

  console.log("\nE2E PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
