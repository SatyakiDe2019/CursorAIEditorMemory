import * as cp from "node:child_process";
import * as path from "node:path";
import * as vscode from "vscode";
import type { EditorKind } from "./paths";
import { resolveRuntimePaths } from "./paths";
import {
  captureFromClipboard,
  getThreadId,
  postEvent,
  runPython,
  setRuntime,
} from "./pipeline";
import { ensureRuntime } from "./setup";
import { dashboardUrl, deactivateServers, ensureServers } from "./servers";

type ContextPick = vscode.QuickPickItem & { contextKind: string };

const CONTEXT_KINDS: ContextPick[] = [
  { label: "User prompt", contextKind: "user_prompt" },
  { label: "Assistant response", contextKind: "assistant_response" },
  { label: "File uploaded", contextKind: "file_uploaded" },
  { label: "Code generated", contextKind: "code_generated" },
  { label: "Decision", contextKind: "decision" },
  { label: "Constraint", contextKind: "constraint" },
  { label: "Enhancement request", contextKind: "enhancement_request" },
  { label: "Accepted change", contextKind: "accepted_change" },
  { label: "Rejected change", contextKind: "rejected_change" },
  { label: "Known issue", contextKind: "known_issue" },
  { label: "Future improvement", contextKind: "future_improvement" },
];

function cfg() {
  return vscode.workspace.getConfiguration("inbuiltMemory");
}

function isEnabled(): boolean {
  return cfg().get<boolean>("enabled", true);
}

function getWorkspace(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function installCursorHooks(
  extensionPath: string,
  python: string,
  output: vscode.OutputChannel,
): Promise<void> {
  const extRoot = path.resolve(extensionPath);
  await new Promise<void>((resolve) => {
    cp.spawn(python, ["-m", "inbuilt_memory.ensure_hooks"], {
      env: {
        ...process.env,
        INBUILT_MEMORY_EXTENSION: extRoot,
        INBUILT_MEMORY_PYTHON: python,
      },
    }).on("close", () => resolve());
  });
  output.appendLine("InbuiltMemory: Cursor user hooks installed (~/.cursor/hooks.json)");
}

async function bootstrap(
  context: vscode.ExtensionContext,
  editor: EditorKind,
  output: vscode.OutputChannel,
) {
  const paths = resolveRuntimePaths(context);
  try {
    await ensureRuntime(context, paths, output);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    output.appendLine(`InbuiltMemory setup failed: ${msg}`);
    vscode.window.showErrorMessage(`InbuiltMemory setup failed: ${msg}`);
    return;
  }

  setRuntime(paths);
  process.env.INBUILT_MEMORY_EXTENSION = context.extensionPath;
  process.env.INBUILT_MEMORY_PYTHON = paths.python;

  const installHooks =
    editor === "cursor" && cfg().get<boolean>("autoInstallHooks", true);
  if (installHooks) {
    await installCursorHooks(context.extensionPath, paths.python, output);
  }

  const ws = getWorkspace();
  if (ws && cfg().get<boolean>("autoInit", true)) {
    try {
      await runPython(ws, ["init"]);
      output.appendLine(`Workspace initialized: ${ws}/.inbuilt-memory`);
    } catch {
      output.appendLine("Workspace init skipped.");
    }
  }

  if (cfg().get<boolean>("autoStartApi", true) && ws) {
    await ensureServers(ws, paths, output);
  }
}

export function activateExtension(
  context: vscode.ExtensionContext,
  editor: EditorKind,
): void {
  const output = vscode.window.createOutputChannel("InbuiltMemory");

  if (!isEnabled()) {
    output.appendLine("InbuiltMemory is disabled via settings.");
    return;
  }

  void bootstrap(context, editor, output);

  context.subscriptions.push(
    vscode.commands.registerCommand("inbuiltMemory.init", async () => {
      const ws = getWorkspace();
      if (!ws) return;
      await runPython(ws, ["init"]);
      vscode.window.showInformationMessage(
        `InbuiltMemory initialized at ${ws}/.inbuilt-memory`,
      );
    }),

    vscode.commands.registerCommand("inbuiltMemory.capturePrompt", async () => {
      await captureWithInput("user_prompt", "Enter user prompt");
    }),

    vscode.commands.registerCommand("inbuiltMemory.captureResponse", async () => {
      await captureWithInput("assistant_response", "Enter assistant response");
    }),

    vscode.commands.registerCommand("inbuiltMemory.captureSelection", async () => {
      const ed = vscode.window.activeTextEditor;
      const text = ed?.document.getText(ed.selection) || "";
      const pick = await vscode.window.showQuickPick(CONTEXT_KINDS, {
        placeHolder: "Context type",
      });
      if (!pick) return;
      const content =
        text ||
        (await vscode.window.showInputBox({ prompt: "Content to capture" })) ||
        "";
      if (!content) return;
      await ingest(pick.contextKind, content, {
        file: ed?.document.uri.fsPath ?? "",
      });
    }),

    vscode.commands.registerCommand("inbuiltMemory.buildGraph", async () => {
      const ws = getWorkspace();
      if (!ws) return;
      await runPython(ws, ["build", getThreadId()]);
      vscode.window.showInformationMessage("Knowledge graph built.");
    }),

    vscode.commands.registerCommand("inbuiltMemory.copyEnhancementPrompt", async () => {
      const ws = getWorkspace();
      if (!ws) return;
      const out = await runPython(ws, ["prompt", getThreadId()], true);
      await vscode.env.clipboard.writeText(out.trim());
      vscode.window.showInformationMessage("Enhancement prompt copied to clipboard.");
    }),

    vscode.commands.registerCommand("inbuiltMemory.openDashboard", () => {
      vscode.env.openExternal(vscode.Uri.parse(dashboardUrl()));
    }),
  );

  const saveWatcher = vscode.workspace.onDidSaveTextDocument(async (doc) => {
    if (!cfg().get<boolean>("autoCapture", true)) return;
    const rel = vscode.workspace.asRelativePath(doc.uri);
    if (rel.includes(".inbuilt-memory")) return;
    await ingest("code_generated", `Saved ${rel}`, { path: doc.uri.fsPath });
  });
  context.subscriptions.push(saveWatcher);

  output.appendLine("InbuiltMemory enabled — capturing thread context.");

  async function captureWithInput(kind: string, prompt: string) {
    const fromClip = await captureFromClipboard();
    const content =
      (await vscode.window.showInputBox({ prompt, value: fromClip })) || "";
    if (!content) return;
    await ingest(kind, content);
  }

  async function ingest(
    kind: string,
    content: string,
    metadata: Record<string, string> = {},
  ) {
    const ws = getWorkspace();
    if (!ws) {
      vscode.window.showErrorMessage("Open a workspace folder first.");
      return;
    }
    const threadId = getThreadId();
    try {
      await postEvent(ws, threadId, kind, content, metadata);
    } catch {
      await runPython(ws, [
        "add",
        threadId,
        "--kind",
        kind,
        "--content",
        content,
        "--meta",
        JSON.stringify(metadata),
      ]);
    }
    output.appendLine(`Captured ${kind}: ${content.slice(0, 80)}…`);
  }
}

export function deactivateExtension(): void {
  deactivateServers();
}
