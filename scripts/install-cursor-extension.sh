#!/usr/bin/env bash
# Build and install the Cursor extension (.vsix) for local testing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

npm run package:extensions

VSIX="$ROOT/packages/cursor-extension/inbuilt-memory-cursor-1.0.0.vsix"
if [[ ! -f "$VSIX" ]]; then
  echo "VSIX not found: $VSIX" >&2
  exit 1
fi

CURSOR_CLI="${CURSOR_CLI:-cursor}"
if command -v "$CURSOR_CLI" &>/dev/null; then
  "$CURSOR_CLI" --install-extension "$VSIX" --force
  echo "Installed Cursor extension from $VSIX"
else
  EXT_DST="${HOME}/.cursor/extensions/inbuilt-memory.inbuilt-memory-cursor-1.0.0"
  rm -rf "$EXT_DST"
  mkdir -p "$(dirname "$EXT_DST")"
  unzip -q -o "$VSIX" -d /tmp/inbuilt-memory-cursor-unpack
  mv /tmp/inbuilt-memory-cursor-unpack/extension "$EXT_DST"
  rm -rf /tmp/inbuilt-memory-cursor-unpack
  echo "Installed by unpack to $EXT_DST"
  echo "Reload Cursor: Developer → Reload Window"
fi
