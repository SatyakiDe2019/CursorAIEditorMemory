#!/usr/bin/env bash
# InbuiltMemory — Cursor hook dispatcher (must always exit 0)
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
LOG="${HOME}/.cursor/hooks/inbuilt-memory.log"
mkdir -p "$(dirname "$LOG")"

export INBUILT_MEMORY_REPO="$ROOT"
export PYTHONPATH="$ROOT/python"

PY="/tmp/inbuilt-memory-venv/bin/python"
if [[ ! -x "$PY" ]]; then
  PY="$ROOT/.venv/bin/python"
fi
if [[ ! -x "$PY" ]]; then
  PY="$(command -v python3 || true)"
fi

if [[ ! -x "$PY" ]]; then
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) ERROR: no python for InbuiltMemory" >>"$LOG"
  echo "{}"
  exit 0
fi

# Remove macOS quarantine if present (can block hook execution)
if xattr -l "$0" 2>/dev/null | grep -q quarantine; then
  xattr -d com.apple.quarantine "$0" 2>/dev/null || true
fi

OUT="$("$PY" -m inbuilt_memory.hooks 2>>"$LOG")" || {
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) ERROR: hook python failed" >>"$LOG"
  echo "{}"
  exit 0
}

if [[ -n "$OUT" ]]; then
  echo "$OUT"
else
  echo "{}"
fi
exit 0
