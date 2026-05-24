#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> InbuiltMemory install (enabled by default)"

# Python backend
if command -v python3 &>/dev/null; then
  python3 -m venv .venv 2>/dev/null || true
  .venv/bin/pip install -e "./python" -q 2>/dev/null || true
fi

# Cursor hooks — always install user-level (default enabled)
./scripts/install-cursor-hooks.sh

# Dev: symlink Cursor extension (or run ./scripts/install-cursor-extension.sh for packaged VSIX)
EXT_DST="${HOME}/.cursor/extensions/inbuilt-memory.inbuilt-memory-cursor-1.0.0"
rm -f "$EXT_DST" 2>/dev/null || true
ln -sf "$ROOT/packages/cursor-extension" "$EXT_DST"

echo ""
echo "Done. InbuiltMemory is enabled by default."
echo "  Reload Cursor → Settings → Hooks (User hooks listed)"
echo "  Dashboard: http://127.0.0.1:9477/dashboard"
