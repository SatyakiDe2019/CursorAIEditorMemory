"""Ensure InbuiltMemory Cursor user hooks are installed (enabled by default)."""

from __future__ import annotations

import json
import os
import stat
from pathlib import Path

HOOKS_TEMPLATE = {
    "version": 1,
    "hooks": {
        "sessionStart": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
        "beforeSubmitPrompt": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
        "afterAgentResponse": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
        "afterFileEdit": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
        "postToolUse": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
        "sessionEnd": [
            {"type": "command", "command": "./hooks/inbuilt-memory-capture.sh"}
        ],
    },
}


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def _resolve_python(repo: Path) -> str:
    env_py = os.environ.get("INBUILT_MEMORY_PYTHON")
    if env_py and Path(env_py).is_file():
        return env_py
    for candidate in (
        Path("/tmp/inbuilt-memory-venv/bin/python"),
        repo / ".venv" / "bin" / "python",
        repo / "runtime" / "venv" / "bin" / "python",
    ):
        if candidate.is_file():
            return str(candidate)
    return "python3"


def ensure_user_hooks(repo: Path | None = None, python: str | None = None) -> bool:
    """Install ~/.cursor/hooks.json and capture script. Returns True if installed/updated."""
    ext = repo or Path(os.environ.get("INBUILT_MEMORY_EXTENSION", _repo_root()))
    cursor_dir = Path.home() / ".cursor"
    hooks_dir = cursor_dir / "hooks"
    hooks_json = cursor_dir / "hooks.json"
    capture_dst = hooks_dir / "inbuilt-memory-capture.sh"
    py = python or _resolve_python(ext)

    hooks_dir.mkdir(parents=True, exist_ok=True)

    script = f"""#!/usr/bin/env bash
set -u
export INBUILT_MEMORY_EXTENSION="{ext}"
export INBUILT_MEMORY_REPO="{ext}"
export INBUILT_MEMORY_PYTHON="{py}"
LOG="${{HOME}}/.cursor/hooks/inbuilt-memory.log"
PY="{py}"
if [[ ! -x "$PY" ]]; then echo "{{}}"; exit 0; fi
OUT="$("$PY" -m inbuilt_memory.hooks 2>>"$LOG")" || {{ echo "{{}}"; exit 0; }}
[[ -n "$OUT" ]] && echo "$OUT" || echo "{{}}"
exit 0
"""
    capture_dst.write_text(script, encoding="utf-8")
    capture_dst.chmod(capture_dst.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    existing: dict = {}
    if hooks_json.exists():
        try:
            existing = json.loads(hooks_json.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}

    merged = {**existing, **HOOKS_TEMPLATE}
    merged["version"] = 1
    hooks = merged.setdefault("hooks", {})
    for event, defs in HOOKS_TEMPLATE["hooks"].items():
        if event not in hooks:
            hooks[event] = defs
        else:
            cmds = {d.get("command") for d in hooks[event]}
            for d in defs:
                if d.get("command") not in cmds:
                    hooks[event].append(d)

    hooks_json.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")
    return True


if __name__ == "__main__":
    ensure_user_hooks()
