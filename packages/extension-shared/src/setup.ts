import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { RuntimePaths } from "./paths";
import { bundledLooksComplete } from "./paths";

function run(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = cp.spawn(cmd, args, { cwd, env, stdio: "pipe" });
    let stderr = "";
    proc.stderr?.on("data", (d) => (stderr += d.toString()));
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `${cmd} exited ${code}`));
    });
  });
}

function copyDir(src: string, dest: string) {
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (name === "node_modules" || name === "__pycache__" || name.startsWith(".")) continue;
    const from = path.join(src, name);
    const to = path.join(dest, name);
    const st = fs.statSync(from);
    if (st.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

export async function ensureRuntime(
  context: vscode.ExtensionContext,
  paths: RuntimePaths,
  output: vscode.OutputChannel,
): Promise<void> {
  await vscode.workspace.fs.createDirectory(context.globalStorageUri);

  if (!bundledLooksComplete(paths)) {
    throw new Error(
      "Extension bundle is incomplete. Rebuild with: npm run build:extensions",
    );
  }

  fs.mkdirSync(paths.runtimeDir, { recursive: true });

  const py = paths.python;
  if (!fs.existsSync(py)) {
    output.appendLine("InbuiltMemory: creating Python virtualenv…");
    const basePy =
      vscode.workspace.getConfiguration("inbuiltMemory").get<string>("pythonPath") ||
      "python3";
    await run(basePy, ["-m", "venv", path.join(paths.runtimeDir, "venv")], paths.runtimeDir);
    output.appendLine("InbuiltMemory: installing Python dependencies (pip)…");
    await run(py, ["-m", "pip", "install", "--upgrade", "pip", "wheel"], paths.runtimeDir);
    await run(py, ["-m", "pip", "install", "-e", paths.bundledPython], paths.runtimeDir);
  }

  const apiNodeModules = path.join(paths.apiDir, "node_modules");
  if (!fs.existsSync(apiNodeModules)) {
    output.appendLine("InbuiltMemory: installing Node API dependencies (npm)…");
    if (fs.existsSync(paths.apiDir)) {
      fs.rmSync(paths.apiDir, { recursive: true, force: true });
    }
    copyDir(paths.bundledApi, paths.apiDir);
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    await run(npm, ["install", "--omit=dev", "--no-audit", "--no-fund"], paths.apiDir);
  }
}
