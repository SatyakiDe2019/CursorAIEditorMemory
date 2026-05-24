import * as cp from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import type { RuntimePaths } from "./paths";

let pythonProc: cp.ChildProcess | null = null;
let nodeProc: cp.ChildProcess | null = null;

export function dashboardUrl(): string {
  const nodePort =
    vscode.workspace.getConfiguration("inbuiltMemory").get<number>("nodeApiPort") ||
    9478;
  return `http://127.0.0.1:${nodePort}/dashboard`;
}

export async function ensureServers(
  workspace: string,
  paths: RuntimePaths,
  output: vscode.OutputChannel,
): Promise<void> {
  const pyPort =
    vscode.workspace.getConfiguration("inbuiltMemory").get<number>("apiPort") || 9477;
  const nodePort =
    vscode.workspace.getConfiguration("inbuiltMemory").get<number>("nodeApiPort") ||
    9478;

  try {
    const res = await fetch(`http://127.0.0.1:${pyPort}/health`);
    if (!res.ok) throw new Error("down");
  } catch {
    if (pythonProc && !pythonProc.killed) {
      /* already starting */
    } else {
      pythonProc = cp.spawn(
        paths.python,
        ["-m", "inbuilt_memory.cli", "-w", workspace, "serve", "--port", String(pyPort)],
        {
          env: {
            ...process.env,
            INBUILT_MEMORY_EXTENSION: path.resolve(paths.bundledPython, "..", ".."),
            INBUILT_MEMORY_PYTHON: paths.python,
          },
          detached: true,
          stdio: "ignore",
        },
      );
      pythonProc.unref();
      output.appendLine(`InbuiltMemory: Python API starting on :${pyPort}`);
    }
  }

  if (!fs.existsSync(paths.webDist)) return;

  try {
    const res = await fetch(`http://127.0.0.1:${nodePort}/health`);
    if (!res.ok) throw new Error("down");
  } catch {
    if (nodeProc && !nodeProc.killed) {
      /* already starting */
    } else {
      const server = path.join(paths.apiDir, "src", "server.mjs");
      nodeProc = cp.spawn(process.execPath, [server], {
        cwd: paths.apiDir,
        env: {
          ...process.env,
          INBUILT_MEMORY_WORKSPACE: workspace,
          INBUILT_MEMORY_PORT: String(nodePort),
          INBUILT_MEMORY_PYTHON_API: `http://127.0.0.1:${pyPort}`,
          INBUILT_MEMORY_WEB_DIST: paths.webDist,
        },
        detached: true,
        stdio: "ignore",
      });
      nodeProc.unref();
      output.appendLine(`InbuiltMemory: dashboard bridge on :${nodePort}`);
    }
  }
}

export function deactivateServers() {
  for (const proc of [pythonProc, nodeProc]) {
    try {
      proc?.kill();
    } catch {
      /* ignore */
    }
  }
  pythonProc = null;
  nodeProc = null;
}
