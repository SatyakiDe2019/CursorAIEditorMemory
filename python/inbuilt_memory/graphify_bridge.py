"""Optional integration with the graphifyy (Graphify) Python package."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from inbuilt_memory.graph_builder import GraphBuilder
from inbuilt_memory.models import ThreadContext


def graphify_available() -> bool:
    return shutil.which("graphify") is not None


def merge_graphify_output(
    base: dict,
    graphify_path: Path,
) -> dict:
    """Merge Graphify semantic graph nodes into our thread graph."""
    if not graphify_path.exists():
        return base
    extra = json.loads(graphify_path.read_text(encoding="utf-8"))
    seen = {n.get("id") for n in base.get("nodes", [])}
    for node in extra.get("nodes", []):
        nid = node.get("id")
        if nid and nid not in seen:
            node.setdefault("source", "INFERRED")
            node.setdefault("node_type", "semantic")
            base["nodes"].append(node)
            seen.add(nid)
    base_links = {(l.get("source"), l.get("target"), l.get("relation")) for l in base.get("links", [])}
    for link in extra.get("links", []):
        key = (link.get("source"), link.get("target"), link.get("relation"))
        if key not in base_links:
            link.setdefault("source_tag", "INFERRED")
            base["links"].append(link)
    return base


def run_graphify_extract(
    corpus_dir: Path,
    output_dir: Path,
    backend: str = "ollama",
) -> Path | None:
    """
    Run `graphify extract` on exported thread corpus (optional, requires graphifyy).
    Falls back silently if CLI is not installed.
    """
    if not graphify_available():
        return None
    out = output_dir / "graphify-out"
    out.mkdir(parents=True, exist_ok=True)
    try:
        subprocess.run(
            [
                "graphify",
                "extract",
                str(corpus_dir),
                "--backend",
                backend,
                "-o",
                str(out),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=600,
        )
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired, FileNotFoundError):
        return None
    candidate = out / "graph.json"
    return candidate if candidate.exists() else None


def build_with_optional_graphify(
    thread: ThreadContext,
    output_dir: Path,
    corpus_dir: Path | None = None,
    use_graphify: bool = False,
    workspace_root: str | Path | None = None,
) -> Path:
    builder = GraphBuilder(thread, workspace_root=workspace_root)
    data = builder.to_graphify_json()
    if use_graphify and corpus_dir and corpus_dir.exists():
        gf_path = run_graphify_extract(corpus_dir, output_dir)
        if gf_path:
            data = merge_graphify_output(data, gf_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    path = output_dir / "graph.json"
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")
    (output_dir / "GRAPH_REPORT.md").write_text(
        builder._write_report(output_dir),
        encoding="utf-8",
    )
    return path
