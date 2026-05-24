import * as vscode from "vscode";
import {
  activateExtension,
  deactivateExtension,
} from "@inbuilt-memory/extension-shared";

export function activate(context: vscode.ExtensionContext) {
  activateExtension(context, "cursor");
}

export function deactivate() {
  deactivateExtension();
}
