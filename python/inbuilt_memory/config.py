"""Workspace config for InbuiltMemory."""

from __future__ import annotations

import json
from pathlib import Path

DEFAULTS = {
    "versionScripts": True,
}


def config_path(workspace: str | Path) -> Path:
    return Path(workspace).resolve() / ".inbuilt-memory" / "config.json"


def load_config(workspace: str | Path) -> dict:
    path = config_path(workspace)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            return {**DEFAULTS, **data}
        except Exception:
            pass
    return dict(DEFAULTS)


def ensure_config(workspace: str | Path) -> Path:
    path = config_path(workspace)
    path.parent.mkdir(parents=True, exist_ok=True)
    if not path.exists():
        path.write_text(json.dumps(DEFAULTS, indent=2) + "\n", encoding="utf-8")
    return path
