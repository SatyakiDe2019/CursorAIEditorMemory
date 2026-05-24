#!/usr/bin/env bash
# Start InbuiltMemory API + React dashboard
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
WORKSPACE="${1:-$ROOT}"

export INBUILT_MEMORY_WORKSPACE="$WORKSPACE"
PY="${ROOT}/.venv/bin/python"
[[ -x "$PY" ]] || PY="/tmp/inbuilt-memory-venv/bin/python"

echo "Workspace: $WORKSPACE"
"$PY" -m inbuilt_memory.cli -w "$WORKSPACE" init 2>/dev/null || true

# Python API
if ! curl -sf "http://127.0.0.1:9477/health" >/dev/null 2>&1; then
  echo "Starting Python API on :9477"
  INBUILT_MEMORY_WORKSPACE="$WORKSPACE" "$PY" -m inbuilt_memory.cli -w "$WORKSPACE" serve --port 9477 &
  sleep 2
fi

# Node bridge
if ! curl -sf "http://127.0.0.1:9478/health" >/dev/null 2>&1; then
  echo "Starting Node API on :9478"
  INBUILT_MEMORY_WORKSPACE="$WORKSPACE" node packages/api/src/server.mjs &
  sleep 1
fi

# React UI
if ! curl -sf "http://127.0.0.1:5173" >/dev/null 2>&1; then
  echo "Starting React dashboard on :5173"
  (cd packages/web && npm run dev -- --host 127.0.0.1) &
  sleep 3
fi

echo ""
echo "Dashboard: http://127.0.0.1:5173"
echo "Python API: http://127.0.0.1:9477"
echo "Node API: http://127.0.0.1:9478"
