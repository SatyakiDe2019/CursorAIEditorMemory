import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";

export type EditorKind = "vscode" | "cursor";

export interface RuntimePaths {
  runtimeDir: string;
  python: string;
  apiDir: string;
  webDist: string;
  bundledPython: string;
  bundledApi: string;
}

export function bundledRoot(extensionPath: string): string {
  return path.join(extensionPath, "bundled");
}

export function runtimeRoot(context: vscode.ExtensionContext): string {
  return path.join(context.globalStorageUri.fsPath, "runtime");
}

export function venvPython(runtimeDir: string): string {
  const win = process.platform === "win32";
  return path.join(runtimeDir, "venv", win ? "Scripts" : "bin", win ? "python.exe" : "python");
}

export function resolveRuntimePaths(context: vscode.ExtensionContext): RuntimePaths {
  const ext = context.extensionPath;
  const runtimeDir = runtimeRoot(context);
  return {
    runtimeDir,
    python: venvPython(runtimeDir),
    apiDir: path.join(runtimeDir, "api"),
    webDist: path.join(bundledRoot(ext), "web"),
    bundledPython: path.join(bundledRoot(ext), "python"),
    bundledApi: path.join(bundledRoot(ext), "api"),
  };
}

export function bundledLooksComplete(paths: RuntimePaths): boolean {
  return (
    fs.existsSync(path.join(paths.bundledPython, "inbuilt_memory", "__init__.py")) &&
    fs.existsSync(path.join(paths.bundledApi, "package.json")) &&
    fs.existsSync(path.join(paths.webDist, "index.html"))
  );
}
