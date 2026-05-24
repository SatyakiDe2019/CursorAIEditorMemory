"""Build Graphify-compatible graph.json from thread context."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

import networkx as nx

from inbuilt_memory.models import ContextEvent, ContextKind, ThreadContext
from inbuilt_memory.versioning import (
    VersionStore,
    format_prompt_version_label,
    format_version_display_label,
    is_library_manifest,
    parse_libraries_from_manifest,
)

# Node labels aligned with Graphify node-link JSON (NetworkX node_link_data).
KIND_TO_NODE_TYPE: dict[ContextKind, str] = {
    ContextKind.USER_PROMPT: "prompt",
    ContextKind.ASSISTANT_RESPONSE: "response",
    ContextKind.FILE_UPLOADED: "file",
    ContextKind.CODE_GENERATED: "code",
    ContextKind.DECISION: "decision",
    ContextKind.CONSTRAINT: "constraint",
    ContextKind.ENHANCEMENT_REQUEST: "enhancement",
    ContextKind.ACCEPTED_CHANGE: "accepted_change",
    ContextKind.REJECTED_CHANGE: "rejected_change",
    ContextKind.KNOWN_ISSUE: "issue",
    ContextKind.FUTURE_IMPROVEMENT: "improvement",
}

_MAX_EMBEDDED_SOURCE = 120_000

KIND_EDGE: dict[ContextKind, str] = {
    ContextKind.USER_PROMPT: "prompted",
    ContextKind.ASSISTANT_RESPONSE: "responded_with",
    ContextKind.FILE_UPLOADED: "uploaded",
    ContextKind.CODE_GENERATED: "generated",
    ContextKind.DECISION: "decided",
    ContextKind.CONSTRAINT: "constrains",
    ContextKind.ENHANCEMENT_REQUEST: "requested_enhancement",
    ContextKind.ACCEPTED_CHANGE: "accepted",
    ContextKind.REJECTED_CHANGE: "rejected",
    ContextKind.KNOWN_ISSUE: "has_issue",
    ContextKind.FUTURE_IMPROVEMENT: "plans_improvement",
}


class GraphBuilder:
    """Deterministic graph builder (no LLM required)."""

    def __init__(self, thread: ThreadContext, workspace_root: str | Path | None = None):
        self.thread = thread
        self.workspace_root = Path(workspace_root).resolve() if workspace_root else None
        self.graph = nx.MultiDiGraph()

    def build(self) -> nx.MultiDiGraph:
        g = self.graph
        tid = self.thread.thread_id
        g.add_node(
            tid,
            id=tid,
            label=self.thread.title,
            node_type="thread",
            source="EXTRACTED",
            workspace=self.thread.workspace_path,
            created_at=self.thread.created_at,
            updated_at=self.thread.updated_at,
        )

        prev_turn_id: str | None = None
        turn_num = 0
        for idx, event in enumerate(self.thread.events):
            self._add_event_node(event, idx)
            g.add_edge(tid, event.id, relation="contains", source="EXTRACTED")

            if event.kind == ContextKind.USER_PROMPT:
                turn_num += 1
                turn_id = f"turn:{event.id}"
                g.add_node(
                    turn_id,
                    id=turn_id,
                    label=f"Turn {turn_num}",
                    node_type="turn",
                    source="EXTRACTED",
                    turn_index=turn_num - 1,
                )
                g.add_edge(tid, turn_id, relation="has_turn", source="EXTRACTED")
                g.add_edge(turn_id, event.id, relation="prompted", source="EXTRACTED")
                if prev_turn_id:
                    g.add_edge(
                        prev_turn_id,
                        turn_id,
                        relation="next_turn",
                        source="EXTRACTED",
                    )
                prev_turn_id = turn_id
            elif (
                event.kind == ContextKind.ASSISTANT_RESPONSE
                and prev_turn_id
            ):
                g.add_edge(
                    prev_turn_id,
                    event.id,
                    relation="responded_with",
                    source="EXTRACTED",
                )

            for rel_id in event.related_ids:
                if g.has_node(rel_id):
                    g.add_edge(
                        event.id,
                        rel_id,
                        relation=KIND_EDGE.get(event.kind, "relates_to"),
                        source="EXTRACTED",
                    )

        self._add_prompt_history_chains(tid)

        if self.workspace_root:
            self._add_script_version_chains(tid)

        return g

    def _add_prompt_history_chains(self, thread_id: str) -> None:
        """
        Chain user prompts under the thread for All Types view:
        thread → Prompt history hub → initial prompt → next prompts …
        """
        g = self.graph
        prompts = [
            e for e in self.thread.events if e.kind == ContextKind.USER_PROMPT
        ]
        if not prompts:
            return

        hub_id = f"prompt:{thread_id}:history"
        if not g.has_node(hub_id):
            g.add_node(
                hub_id,
                id=hub_id,
                label="Prompt history",
                node_type="prompt_hub",
                source="EXTRACTED",
            )
            g.add_edge(
                thread_id,
                hub_id,
                relation="has_prompt_history",
                source="EXTRACTED",
            )

        prev_id = hub_id
        first_relation = "has_prompt"

        for idx, event in enumerate(prompts):
            if not g.has_node(event.id):
                continue
            is_base = idx == 0
            label = format_prompt_version_label(
                event.content,
                is_base=is_base,
                version_index=idx,
                timestamp=event.timestamp,
            )
            g.nodes[event.id]["label"] = label
            g.nodes[event.id]["is_base"] = is_base
            g.nodes[event.id]["prompt_index"] = idx

            g.add_edge(
                prev_id,
                event.id,
                relation=first_relation if idx == 0 else "next_prompt",
                source="EXTRACTED",
            )
            prev_id = event.id
            first_relation = "next_prompt"

    def _normalize_file_rel(self, path: str) -> str | None:
        if not path or not path.strip():
            return None
        p = Path(path.strip())
        if p.is_absolute() and self.workspace_root:
            try:
                return str(p.relative_to(self.workspace_root))
            except ValueError:
                return None
        return str(p).lstrip("./")

    def _first_intro_events(self) -> dict[str, str]:
        """Map workspace-relative file path → first introduction event id."""
        intros: dict[str, str] = {}
        for event in self.thread.events:
            meta = event.metadata or {}
            path = meta.get("file_path") or meta.get("path") or ""
            if event.kind == ContextKind.FILE_UPLOADED and not path:
                path = event.content.strip()
            rel = self._normalize_file_rel(path)
            if not rel:
                continue
            if rel not in intros:
                intros[rel] = event.id
        return intros

    def _file_version_timelines(self) -> dict[str, list[str]]:
        """Map file rel path → ordered version_id list (chronological)."""
        store = VersionStore(self.workspace_root)  # type: ignore[arg-type]
        timelines: dict[str, list[tuple[str, str]]] = defaultdict(list)
        for bundle in store.list_versions(self.thread.thread_id):
            vid = bundle["id"]
            created = bundle.get("created_at", vid)
            for rel in bundle.get("files", []):
                if any(existing[0] == vid for existing in timelines[rel]):
                    continue
                timelines[rel].append((vid, created))
        return {
            rel: [vid for vid, _ in sorted(items, key=lambda x: x[1])]
            for rel, items in timelines.items()
        }

    def _add_script_version_chains(self, thread_id: str) -> None:
        """
        Chain version snapshots under the thread (main node):
        thread → file (base) → file (dated v1) → file (dated v2) …
        """
        g = self.graph
        intros = self._first_intro_events()
        timelines = self._file_version_timelines()
        store = VersionStore(self.workspace_root)  # type: ignore[arg-type]

        tracked = set(intros) | set(timelines)
        for file_rel in sorted(tracked):
            filename = Path(file_rel).name
            version_ids = timelines.get(file_rel, [])
            if not version_ids:
                continue

            intro_event_id = intros.get(file_rel)
            anchor_id = f"script:{thread_id}:{file_rel}"
            if not g.has_node(anchor_id):
                g.add_node(
                    anchor_id,
                    id=anchor_id,
                    label=filename,
                    node_type="script",
                    file_rel=file_rel,
                    source="EXTRACTED",
                )
                g.add_edge(
                    thread_id,
                    anchor_id,
                    relation="has_script",
                    source="EXTRACTED",
                )
                if intro_event_id and g.has_node(intro_event_id):
                    g.add_edge(
                        intro_event_id,
                        anchor_id,
                        relation="introduced",
                        source="EXTRACTED",
                    )

            prev_node_id = anchor_id
            first_relation = "has_version"

            for idx, vid in enumerate(version_ids):
                is_base = idx == 0
                node_id = f"scriptver:{thread_id}:{file_rel}:{vid}"
                label = format_version_display_label(
                    filename, vid if not is_base else None, is_base=is_base
                )
                manifest = is_library_manifest(file_rel)
                node_type = "manifest_version" if manifest else "script_version"

                source_content = ""
                try:
                    raw = store.read_file(thread_id, vid, file_rel)
                    if len(raw) <= _MAX_EMBEDDED_SOURCE:
                        source_content = raw
                except (OSError, FileNotFoundError):
                    pass

                g.add_node(
                    node_id,
                    id=node_id,
                    label=label,
                    node_type=node_type,
                    file_rel=file_rel,
                    version_id=vid,
                    is_base=is_base,
                    source_content=source_content,
                    source="EXTRACTED",
                )
                g.add_edge(
                    prev_node_id,
                    node_id,
                    relation=first_relation if idx == 0 else "next_version",
                    source="EXTRACTED",
                )

                if manifest:
                    try:
                        content = store.read_file(thread_id, vid, file_rel)
                        for lib in parse_libraries_from_manifest(file_rel, content):
                            lib_name = lib["library_name"]
                            lib_ver = lib["library_version"]
                            lib_id = (
                                f"library:{thread_id}:{file_rel}:{vid}:"
                                f"{lib_name}@{lib_ver}"
                            )
                            if g.has_node(lib_id):
                                continue
                            g.add_node(
                                lib_id,
                                id=lib_id,
                                label=f"{lib_name}@{lib_ver}",
                                node_type="library",
                                library_name=lib_name,
                                library_version=lib_ver,
                                file_rel=file_rel,
                                version_id=vid,
                                source="EXTRACTED",
                            )
                            g.add_edge(
                                node_id,
                                lib_id,
                                relation="declares",
                                source="EXTRACTED",
                            )
                    except (OSError, FileNotFoundError):
                        pass

                prev_node_id = node_id
                first_relation = "next_version"

            # Link edit events that produced each snapshot to its version node
            for event in self.thread.events:
                meta = event.metadata or {}
                ev_rel = self._normalize_file_rel(
                    meta.get("file_path") or meta.get("path") or ""
                )
                ev_vid = meta.get("version_id")
                if ev_rel != file_rel or not ev_vid:
                    continue
                ver_node = f"scriptver:{thread_id}:{file_rel}:{ev_vid}"
                if g.has_node(ver_node):
                    g.add_edge(
                        event.id,
                        ver_node,
                        relation="snapshot_of",
                        source="EXTRACTED",
                    )

    def _add_event_node(self, event: ContextEvent, index: int) -> None:
        label = event.content[:120] + ("…" if len(event.content) > 120 else "")
        self.graph.add_node(
            event.id,
            id=event.id,
            label=label,
            full_content=event.content,
            node_type=KIND_TO_NODE_TYPE[event.kind],
            kind=event.kind.value,
            source="EXTRACTED",
            timestamp=event.timestamp,
            index=index,
            **{k: v for k, v in event.metadata.items() if isinstance(v, (str, int, float, bool))},
        )

    def to_graphify_json(self) -> dict[str, Any]:
        """Export as node-link JSON consumed by Graphify UI and our React viewer."""
        data = nx.node_link_data(self.build(), edges="links")
        data["directed"] = True
        data["multigraph"] = True
        data["graph"] = {
            "name": f"inbuilt-memory:{self.thread.thread_id}",
            "thread_id": self.thread.thread_id,
            "title": self.thread.title,
            "workspace": self.thread.workspace_path,
            "version": "1.0",
            "generator": "inbuilt-memory",
        }
        data["summary"] = self._build_summary()
        return data

    def _build_summary(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        for kind in ContextKind:
            counts[kind.value] = len(self.thread.events_by_kind(kind))
        return counts

    def write(self, output_dir: Path) -> Path:
        output_dir.mkdir(parents=True, exist_ok=True)
        path = output_dir / "graph.json"
        path.write_text(
            json.dumps(self.to_graphify_json(), indent=2),
            encoding="utf-8",
        )
        report = self._write_report(output_dir)
        (output_dir / "GRAPH_REPORT.md").write_text(report, encoding="utf-8")
        return path

    def _write_report(self, output_dir: Path) -> str:
        s = self._build_summary()
        lines = [
            f"# Thread Context Report: {self.thread.title}",
            "",
            f"- **Thread ID:** `{self.thread.thread_id}`",
            f"- **Workspace:** `{self.thread.workspace_path or 'n/a'}`",
            f"- **Events:** {len(self.thread.events)}",
            "",
            "## Context summary",
            "",
        ]
        for kind in ContextKind:
            n = s.get(kind.value, 0)
            if n:
                lines.append(f"- **{kind.value.replace('_', ' ').title()}:** {n}")
        lines.extend(["", "## Enhancement context", ""])
        enhancements = self.thread.events_by_kind(ContextKind.ENHANCEMENT_REQUEST)
        if enhancements:
            for e in enhancements[-5:]:
                lines.append(f"- {e.content[:200]}")
        else:
            lines.append("_No enhancement requests yet._")
        lines.extend(["", "## Known issues", ""])
        issues = self.thread.events_by_kind(ContextKind.KNOWN_ISSUE)
        if issues:
            for e in issues:
                lines.append(f"- {e.content[:200]}")
        else:
            lines.append("_None recorded._")
        lines.extend(["", "## Future improvements", ""])
        futures = self.thread.events_by_kind(ContextKind.FUTURE_IMPROVEMENT)
        if futures:
            for e in futures:
                lines.append(f"- {e.content[:200]}")
        else:
            lines.append("_None recorded._")
        return "\n".join(lines) + "\n"
