#!/usr/bin/env node
/**
 * Run Vite from this package's node_modules (never npx / /private/tmp caches).
 */
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(webRoot, "package.json"));

function resolveViteBin() {
  const candidates = [
    () => path.join(webRoot, "node_modules/vite/bin/vite.js"),
    () => require.resolve("vite/bin/vite.js"),
    () => path.join(webRoot, "../../node_modules/vite/bin/vite.js"),
  ];
  for (const pick of candidates) {
    try {
      const bin = pick();
      if (existsSync(bin)) return bin;
    } catch {
      /* try next */
    }
  }
  console.error(
    [
      "Vite is not installed in this workspace.",
      "",
      "From the repo root:",
      "  cd /path/to/InbuiltMemory",
      "  npm install",
      "  npm run dev:web",
      "",
      "Do not use: npx vite",
    ].join("\n"),
  );
  process.exit(1);
}

const viteBin = resolveViteBin();
const args = process.argv.slice(2);

const child = spawn(process.execPath, [viteBin, ...args], {
  cwd: webRoot,
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_PATH: "",
  },
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
