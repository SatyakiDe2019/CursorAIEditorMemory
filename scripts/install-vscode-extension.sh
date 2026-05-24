#!/usr/bin/env bash
# Build and install the VS Code extension (.vsix) for local testing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

npm run package:extensions

VSIX="$ROOT/packages/vscode-extension/inbuilt-memory-1.0.0.vsix"
if [[ ! -f "$VSIX" ]]; then
  echo "VSIX not found: $VSIX" >&2
  exit 1
fi

if command -v code &>/dev/null; then
  code --install-extension "$VSIX" --force
  echo "Installed VS Code extension from $VSIX"
else
  echo "VSIX built at: $VSIX"
  echo "Install manually: code --install-extension \"$VSIX\""
fi
