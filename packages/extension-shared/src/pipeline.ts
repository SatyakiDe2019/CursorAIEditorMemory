import * as cp from "node:child_process";
import * as vscode from "vscode";
import type { RuntimePaths } from "./paths";

let runtime: RuntimePaths | null = null;

export function setRuntime(paths: RuntimePaths) {
  runtime = paths;
}

function pythonExe(): string {
  if (!runtime?.python) {
    throw new Error("InbuiltMemory runtime not initialized");
  }
  return runtime.python;
}

export function getThreadId(): string {
  const stored = vscode.workspace
    .getConfiguration("inbuiltMemory")
    .get<string>("threadId");
  if (stored) return stored;
  const id = `thread-${Date.now()}`;
  vscode.workspace
    .getConfiguration("inbuiltMemory")
    .update("threadId", id, vscode.ConfigurationTarget.Workspace);
  return id;
}

export async function captureFromClipboard(): Promise<string> {
  return vscode.env.clipboard.readText();
}

export function runPython(
  workspace: string,
  args: string[],
  captureStdout = false,
): Promise<string> {
  const python = pythonExe();
  return new Promise((resolve, reject) => {
    const proc = cp.spawn(
      python,
      ["-m", "inbuilt_memory.cli", "-w", workspace, ...args],
      { env: process.env },
    );
    let stdout = "";
    let stderr = "";
    proc.stdout?.on("data", (d) => (stdout += d.toString()));
    proc.stderr?.on("data", (d) => (stderr += d.toString()));
    proc.on("close", (code) => {
      if (code === 0) resolve(stdout);
      else reject(new Error(stderr || `Exit ${code}`));
    });
  });
}

export async function postEvent(
  workspace: string,
  threadId: string,
  kind: string,
  content: string,
  metadata: Record<string, string>,
): Promise<void> {
  const port =
    vscode.workspace.getConfiguration("inbuiltMemory").get<number>("apiPort") ||
    9477;
  const res = await fetch(`http://127.0.0.1:${port}/threads/${threadId}/events`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ thread_id: threadId, kind, content, metadata }),
  });
  if (!res.ok) throw new Error(`API ${res.status}`);
}
