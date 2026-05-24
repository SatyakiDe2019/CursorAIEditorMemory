#!/usr/bin/env node
/**
 * Copy Python, Node API, and built web UI into extension bundled/ folders.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const EXT_PACKAGES = [
  "packages/vscode-extension",
  "packages/cursor-extension",
];

function rm(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function mkdirp(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(src, dest) {
  mkdirp(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function copyDir(src, dest, filter) {
  if (!fs.existsSync(src)) return;
  mkdirp(dest);
  for (const name of fs.readdirSync(src)) {
    if (filter && !filter(name, path.join(src, name))) continue;
    const from = path.join(src, name);
    const to = path.join(dest, name);
    const st = fs.statSync(from);
    if (st.isDirectory()) copyDir(from, to, filter);
    else copyFile(from, to);
  }
}

function pyFilter(name, full) {
  if (name === "__pycache__" || name.endsWith(".pyc")) return false;
  if (name === "tests" && full.includes(`${path.sep}python${path.sep}`)) return false;
  if (name.startsWith(".") && name !== ".gitkeep") return false;
  return true;
}

function bundlePython(destPython) {
  rm(destPython);
  mkdirp(destPython);
  copyFile(
    path.join(ROOT, "python", "pyproject.toml"),
    path.join(destPython, "pyproject.toml"),
  );
  copyDir(path.join(ROOT, "python", "inbuilt_memory"), path.join(destPython, "inbuilt_memory"), pyFilter);
}

function bundleApi(destApi) {
  rm(destApi);
  mkdirp(destApi);
  copyFile(
    path.join(ROOT, "packages", "api", "package.json"),
    path.join(destApi, "package.json"),
  );
  mkdirp(path.join(destApi, "src"));
  copyFile(
    path.join(ROOT, "packages", "api", "src", "server.mjs"),
    path.join(destApi, "src", "server.mjs"),
  );
}

function bundleWeb(destWeb) {
  const dist = path.join(ROOT, "packages", "web", "dist");
  if (!fs.existsSync(path.join(dist, "index.html"))) {
    console.error("Web dist missing. Run: INBUILT_MEMORY_EXTENSION_BUILD=1 npm run build -w @inbuilt-memory/web");
    process.exit(1);
  }
  rm(destWeb);
  copyDir(dist, destWeb);
}

function bundleShared(extRoot) {
  const dest = path.join(extRoot, "node_modules", "@inbuilt-memory", "extension-shared");
  rm(dest);
  mkdirp(path.join(dest, "out"));
  copyFile(
    path.join(ROOT, "packages", "extension-shared", "package.json"),
    path.join(dest, "package.json"),
  );
  copyDir(path.join(ROOT, "packages", "extension-shared", "out"), path.join(dest, "out"));
}

function bundleInto(extRel) {
  const extRoot = path.join(ROOT, extRel);
  const bundled = path.join(extRoot, "bundled");
  bundlePython(path.join(bundled, "python"));
  bundleApi(path.join(bundled, "api"));
  bundleWeb(path.join(bundled, "web"));
  bundleShared(extRoot);
  console.log(`Bundled → ${extRel}/bundled`);
}

const webDistIndex = path.join(ROOT, "packages", "web", "dist", "index.html");
if (!fs.existsSync(webDistIndex) || process.env.FORCE_WEB_BUILD === "1") {
  console.log("Building web dashboard (extension base /dashboard/)…");
  const web = spawnSync(
    "node",
    ["scripts/dev.mjs", "build"],
    {
      cwd: path.join(ROOT, "packages", "web"),
      stdio: "inherit",
      env: { ...process.env, INBUILT_MEMORY_EXTENSION_BUILD: "1" },
    },
  );
  if (web.status !== 0) process.exit(web.status ?? 1);
} else {
  console.log("Using existing packages/web/dist (set FORCE_WEB_BUILD=1 to rebuild)");
}

for (const pkg of EXT_PACKAGES) {
  bundleInto(pkg);
}

console.log("Done. Package VSIX: npm run package:extensions");
