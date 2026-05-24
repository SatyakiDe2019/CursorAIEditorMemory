"""Date-time + version snapshots for generated/edited scripts."""

from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

SCRIPT_EXTENSIONS = {
    ".py", ".js", ".ts", ".tsx", ".jsx", ".mjs", ".cjs",
    ".sh", ".bash", ".zsh", ".go", ".rs", ".java", ".kt",
    ".rb", ".php", ".swift", ".cs", ".cpp", ".c", ".h",
    ".sql", ".vue", ".svelte", ".dart", ".lua", ".r",
    ".md", ".json", ".yaml", ".yml", ".toml",
}

LIBRARY_MANIFEST_NAMES = frozenset({
    "package.json",
    "package-lock.json",
    "requirements.txt",
    "pyproject.toml",
    "Pipfile",
    "composer.json",
    "go.mod",
    "Cargo.toml",
})

_MONTH_ABBR = (
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_version_stamp(dt: datetime, version_num: int) -> str:
    """e.g. 2026-05-17T14-30-45_v3"""
    return f"{dt.strftime('%Y-%m-%dT%H-%M-%S')}_v{version_num}"


def _versioned_filename(original_name: str, stamp: str) -> str:
    """e.g. capture.sh -> capture_2026-05-17T14-30-45_v3.sh"""
    path = Path(original_name)
    stem = path.stem
    suffix = "".join(path.suffixes) or path.suffix
    return f"{stem}_{stamp}{suffix}"


def is_library_manifest(rel_path: str) -> bool:
    return Path(rel_path).name in LIBRARY_MANIFEST_NAMES


def format_prompt_version_label(
    content: str,
    *,
    is_base: bool = False,
    version_index: int = 0,
    timestamp: str | None = None,
) -> str:
    """Human-readable label for a user prompt in the conversation timeline."""
    snippet = content.strip()
    if len(snippet) > 72:
        snippet = snippet[:72] + "…"
    if is_base:
        return f"{snippet} (initial)"
    if timestamp:
        try:
            dt = datetime.fromisoformat(timestamp.replace("Z", "+00:00"))
            mon = _MONTH_ABBR[dt.month - 1]
            stamp = f"{dt.day}.{mon}.{dt.year}.{dt.hour:02d}.{dt.minute:02d}"
            return f"{snippet} (v{version_index + 1} — {stamp})"
        except (ValueError, TypeError):
            pass
    return f"{snippet} (v{version_index + 1})"


def format_version_display_label(
    filename: str,
    version_id: str | None = None,
    *,
    is_base: bool = False,
) -> str:
    """
    Human-readable version label for graph nodes.
    e.g. a.py (base version), a.py (a_17.Mar.2026.16.14)
    """
    if is_base:
        return f"{filename} (base version)"
    if not version_id:
        return filename
    stem = Path(filename).stem
    m = re.match(
        r"(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})_v\d+",
        version_id,
    )
    if not m:
        return f"{filename} ({stem}_{version_id})"
    year, month, day, hour, minute, _sec = m.groups()
    mon = _MONTH_ABBR[int(month) - 1]
    return f"{filename} ({stem}_{int(day)}.{mon}.{year}.{hour}.{minute})"


def parse_libraries_from_manifest(rel_path: str, content: str) -> list[dict[str, str]]:
    """Extract library name + version entries from dependency manifest files."""
    name = Path(rel_path).name
    libs: list[dict[str, str]] = []

    if name == "package.json":
        try:
            data = json.loads(content)
        except json.JSONDecodeError:
            return libs
        for section in ("dependencies", "devDependencies", "peerDependencies"):
            block = data.get(section) or {}
            if isinstance(block, dict):
                for lib_name, ver in block.items():
                    if isinstance(ver, str):
                        libs.append({"library_name": lib_name, "library_version": ver})
        return libs

    if name in ("requirements.txt", "requirements-dev.txt"):
        for line in content.splitlines():
            line = line.strip()
            if not line or line.startswith("#") or line.startswith("-"):
                continue
            for sep in ("==", ">=", "<=", "~=", "!="):
                if sep in line:
                    pkg, ver = line.split(sep, 1)
                    libs.append({
                        "library_name": pkg.strip(),
                        "library_version": ver.strip(),
                    })
                    break
            else:
                libs.append({"library_name": line, "library_version": "*"})
        return libs

    if name == "pyproject.toml":
        in_deps = False
        for line in content.splitlines():
            stripped = line.strip()
            if stripped in ("[project.dependencies]", "[tool.poetry.dependencies]"):
                in_deps = True
                continue
            if in_deps and stripped.startswith("["):
                break
            if in_deps and "=" in stripped and not stripped.startswith("#"):
                key, _, val = stripped.partition("=")
                ver = val.strip().strip('"').strip("'")
                libs.append({
                    "library_name": key.strip(),
                    "library_version": ver,
                })
        return libs

    return libs


def is_script_path(path: Path) -> bool:
    if path.name.startswith("."):
        return False
    if ".inbuilt-memory" in path.parts:
        return False
    return path.suffix.lower() in SCRIPT_EXTENSIONS or path.suffix == ""


class VersionStore:
    """Stores versioned script snapshots under .inbuilt-memory/versions/."""

    def __init__(self, workspace_root: str | Path):
        self.root = Path(workspace_root).resolve()
        self.storage = self.root / ".inbuilt-memory"
        self.versions_root = self.storage / "versions"
        self.versions_root.mkdir(parents=True, exist_ok=True)
        self._config_path = self.storage / "config.json"

    def is_enabled(self) -> bool:
        if not self._config_path.exists():
            return True
        try:
            cfg = json.loads(self._config_path.read_text(encoding="utf-8"))
            return bool(cfg.get("versionScripts", True))
        except Exception:
            return True

    def _thread_versions_dir(self, thread_id: str) -> Path:
        d = self.versions_root / thread_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _index_path(self, thread_id: str) -> Path:
        return self._thread_versions_dir(thread_id) / "index.json"

    def _load_index(self, thread_id: str) -> dict[str, Any]:
        path = self._index_path(thread_id)
        if path.exists():
            try:
                return json.loads(path.read_text(encoding="utf-8"))
            except Exception:
                pass
        return {
            "thread_id": thread_id,
            "next_version": 1,
            "current_generation_id": None,
            "current_version_id": None,
            "versions": [],
        }

    def _save_index(self, thread_id: str, index: dict[str, Any]) -> None:
        self._index_path(thread_id).write_text(
            json.dumps(index, indent=2), encoding="utf-8"
        )

    def _resolve_source(self, file_path: str) -> Path | None:
        p = Path(file_path)
        if not p.is_absolute():
            p = self.root / p
        p = p.resolve()
        if not p.is_file():
            return None
        try:
            p.relative_to(self.root)
        except ValueError:
            return None
        if not is_script_path(p):
            return None
        return p

    def snapshot_file(
        self,
        thread_id: str,
        file_path: str,
        generation_id: str | None = None,
        source: str = "agent",
    ) -> str | None:
        """
        Snapshot a script file into a version bundle.
        Returns version_id (e.g. 2026-05-17T14-30-45_v3) or None if skipped.
        """
        if not self.is_enabled():
            return None
        src = self._resolve_source(file_path)
        if not src:
            return None

        index = self._load_index(thread_id)
        rel = str(src.relative_to(self.root))
        now = _utc_now()
        gen = generation_id or f"manual-{now.timestamp()}"

        version_id = index.get("current_version_id")
        bundle_dir: Path | None = None

        if index.get("current_generation_id") == gen and version_id:
            bundle_dir = self._thread_versions_dir(thread_id) / version_id
        else:
            version_num = index["next_version"]
            version_id = _format_version_stamp(now, version_num)
            bundle_dir = self._thread_versions_dir(thread_id) / version_id
            bundle_dir.mkdir(parents=True, exist_ok=True)
            index["next_version"] = version_num + 1
            index["current_generation_id"] = gen
            index["current_version_id"] = version_id
            index["versions"].append({
                "id": version_id,
                "created_at": now.isoformat(),
                "generation_id": gen,
                "source": source,
                "files": [],
                "versioned_names": {},
            })

        entry = index["versions"][-1]
        if rel not in entry["files"]:
            entry["files"].append(rel)

        files_dir = bundle_dir / "files"
        scripts_dir = bundle_dir / "scripts"
        files_dir.mkdir(parents=True, exist_ok=True)
        scripts_dir.mkdir(parents=True, exist_ok=True)

        dest_rel = files_dir / rel
        dest_rel.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dest_rel)

        vname = _versioned_filename(src.name, version_id)
        entry["versioned_names"][rel] = vname
        shutil.copy2(src, scripts_dir / vname)

        manifest = {
            "version_id": version_id,
            "created_at": entry["created_at"],
            "generation_id": gen,
            "source": source,
            "files": entry["files"],
            "versioned_names": entry["versioned_names"],
        }
        (bundle_dir / "manifest.json").write_text(
            json.dumps(manifest, indent=2), encoding="utf-8"
        )
        self._save_index(thread_id, index)
        return version_id

    def _merge_versions_from_disk(self, thread_id: str) -> list[dict[str, Any]]:
        """Merge index.json with on-disk bundle manifests (index can be truncated)."""
        by_id: dict[str, dict[str, Any]] = {}
        index = self._load_index(thread_id)
        for entry in index.get("versions", []):
            vid = entry.get("id")
            if vid:
                by_id[vid] = dict(entry)

        thread_dir = self._thread_versions_dir(thread_id)
        for child in thread_dir.iterdir():
            if not child.is_dir() or child.name.startswith("."):
                continue
            manifest_path = child / "manifest.json"
            if not manifest_path.is_file():
                continue
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            except Exception:
                continue
            vid = str(manifest.get("version_id") or child.name)
            merged = dict(by_id.get(vid, {}))
            merged["id"] = vid
            merged["created_at"] = manifest.get(
                "created_at", merged.get("created_at", "")
            )
            merged["generation_id"] = manifest.get(
                "generation_id", merged.get("generation_id")
            )
            merged["source"] = manifest.get("source", merged.get("source", "disk"))
            files = list(merged.get("files") or [])
            for rel in manifest.get("files") or []:
                if rel not in files:
                    files.append(rel)
            merged["files"] = files
            names = dict(merged.get("versioned_names") or {})
            names.update(manifest.get("versioned_names") or {})
            merged["versioned_names"] = names
            by_id[vid] = merged

        return sorted(by_id.values(), key=lambda v: v.get("created_at", v.get("id", "")))

    def rebuild_index_from_disk(self, thread_id: str) -> dict[str, Any]:
        """Rebuild index.json from all bundle folders (recovers truncated index)."""
        versions = self._merge_versions_from_disk(thread_id)
        max_v = 0
        for entry in versions:
            m = re.search(r"_v(\d+)$", entry.get("id", ""))
            if m:
                max_v = max(max_v, int(m.group(1)))
        current = self._load_index(thread_id)
        index = {
            "thread_id": thread_id,
            "next_version": max(max_v + 1, current.get("next_version", 1)),
            "current_generation_id": current.get("current_generation_id"),
            "current_version_id": current.get("current_version_id"),
            "versions": versions,
        }
        self._save_index(thread_id, index)
        return index

    def list_versions(self, thread_id: str) -> list[dict[str, Any]]:
        index = self._load_index(thread_id)
        merged = self._merge_versions_from_disk(thread_id)
        if len(merged) > len(index.get("versions", [])):
            self.rebuild_index_from_disk(thread_id)
        return merged

    def get_version(self, thread_id: str, version_id: str) -> dict[str, Any] | None:
        for v in self.list_versions(thread_id):
            if v["id"] == version_id:
                return v
        return None

    def restore_version(
        self,
        thread_id: str,
        version_id: str,
        file_rel: str | None = None,
    ) -> list[str]:
        """Restore file(s) from a version bundle to the workspace. Returns restored paths."""
        bundle = self._thread_versions_dir(thread_id) / version_id
        manifest_path = bundle / "manifest.json"
        if not manifest_path.exists():
            raise FileNotFoundError(f"Version not found: {version_id}")

        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        targets = [file_rel] if file_rel else manifest.get("files", [])
        restored: list[str] = []

        for rel in targets:
            src = bundle / "files" / rel
            if not src.exists():
                continue
            dest = self.root / rel
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dest)
            restored.append(rel)

        return restored

    def read_file(self, thread_id: str, version_id: str, file_rel: str) -> str:
        path = self._thread_versions_dir(thread_id) / version_id / "files" / file_rel
        if not path.is_file():
            raise FileNotFoundError(f"{file_rel} not in {version_id}")
        return path.read_text(encoding="utf-8", errors="replace")

    def compare(
        self,
        thread_id: str,
        version_a: str,
        version_b: str,
        file_rel: str,
    ) -> dict[str, Any]:
        return {
            "file": file_rel,
            "left": {
                "version_id": version_a,
                "content": self.read_file(thread_id, version_a, file_rel),
            },
            "right": {
                "version_id": version_b,
                "content": self.read_file(thread_id, version_b, file_rel),
            },
        }

    def close_generation(self, thread_id: str) -> None:
        """Finalize current version bundle (e.g. on session end)."""
        index = self._load_index(thread_id)
        index["current_generation_id"] = None
        index["current_version_id"] = None
        self._save_index(thread_id, index)
