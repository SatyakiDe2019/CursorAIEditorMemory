#!/usr/bin/env bash
# Install InbuiltMemory hooks so they appear in Cursor Settings → Hooks
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
USER_CURSOR="${HOME}/.cursor"
HOOKS_DIR="${USER_CURSOR}/hooks"
CAPTURE_SRC="${ROOT}/.cursor/hooks/capture.sh"
CAPTURE_DST="${HOOKS_DIR}/inbuilt-memory-capture.sh"
HOOKS_JSON="${USER_CURSOR}/hooks.json"

mkdir -p "$HOOKS_DIR"
cp "$CAPTURE_SRC" "$CAPTURE_DST"
chmod +x "$CAPTURE_DST"
xattr -d com.apple.quarantine "$CAPTURE_DST" 2>/dev/null || true

# Resolve python for wrapper
PY="/tmp/inbuilt-memory-venv/bin/python"
[[ -x "$PY" ]] || PY="${ROOT}/.venv/bin/python"
[[ -x "$PY" ]] || PY="$(command -v python3)"

cat >"$HOOKS_JSON" <<EOF
{
  "version": 1,
  "hooks": {
    "sessionStart": [
      { "type": "command", "command": "./hooks/inbuilt-memory-capture.sh" }
    ],
    "beforeSubmitPrompt": [
      { "type": "command", "command": "./hooks/inbuilt-memory-capture.sh" }
    ],
    "afterAgentResponse": [
      { "type": "command", "command": "./hooks/inbuilt-memory-capture.sh" }
    ],
    "afterFileEdit": [
      { "type": "command", "command": "./hooks/inbuilt-memory-capture.sh" }
    ],
    "postToolUse": [
      { "type": "command", "command": "./hooks/inbuilt-memory-capture.sh" }
    ]
  }
}
EOF

# User-level wrapper with absolute paths (runs from ~/.cursor/)
cat >"$CAPTURE_DST" <<WRAP
#!/usr/bin/env bash
set -u
export INBUILT_MEMORY_REPO="$ROOT"
export PYTHONPATH="$ROOT/python"
LOG="\${HOME}/.cursor/hooks/inbuilt-memory.log"
PY="$PY"
if [[ ! -x "\$PY" ]]; then
  echo "{}" >>"\$LOG"
  echo "{}"
  exit 0
fi
OUT="\$(\$PY -m inbuilt_memory.hooks 2>>"\$LOG")" || { echo "{}"; exit 0; }
[[ -n "\$OUT" ]] && echo "\$OUT" || echo "{}"
exit 0
WRAP
chmod +x "$CAPTURE_DST"

echo "Installed user hooks:"
echo "  $HOOKS_JSON"
echo "  $CAPTURE_DST"
echo ""
echo "Project hooks (requires trusted workspace):"
echo "  ${ROOT}/.cursor/hooks.json"
echo ""
echo "Next steps:"
echo "  1. Reload Cursor (Cmd+Shift+P → Developer: Reload Window)"
echo "  2. Open Settings → Hooks — you should see User hooks listed"
echo "  3. For project hooks: Cmd+Shift+P → Workspaces: Manage Workspace Trust → Trust"
echo "  4. Open folder: $ROOT"
