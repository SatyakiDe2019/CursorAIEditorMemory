"""Unit tests for graph builder and pipeline."""

import json
from pathlib import Path

import pytest

from inbuilt_memory.graph_builder import GraphBuilder
from inbuilt_memory.models import ContextEvent, ContextKind, ThreadContext
from inbuilt_memory.pipeline import ContextPipeline
from inbuilt_memory.versioning import VersionStore


@pytest.fixture
def sample_thread() -> ThreadContext:
    t = ThreadContext(thread_id="test-thread-1", title="Auth feature")
    events = [
        ("Build JWT auth", ContextKind.USER_PROMPT),
        ("Here is the implementation...", ContextKind.ASSISTANT_RESPONSE),
        ("src/auth.py", ContextKind.FILE_UPLOADED),
        ("def login(): ...", ContextKind.CODE_GENERATED),
        ("Use RS256 not HS256", ContextKind.DECISION),
        ("Must support OAuth2", ContextKind.CONSTRAINT),
        ("Add refresh tokens", ContextKind.ENHANCEMENT_REQUEST),
        ("Merged PR #12", ContextKind.ACCEPTED_CHANGE),
        ("Rejected cookie-only auth", ContextKind.REJECTED_CHANGE),
        ("Rate limiter flaky under load", ContextKind.KNOWN_ISSUE),
        ("Add metrics dashboard", ContextKind.FUTURE_IMPROVEMENT),
    ]
    for content, kind in events:
        t.add_event(ContextEvent(kind=kind, content=content))
    return t


def test_graph_has_all_node_types(sample_thread: ThreadContext):
    data = GraphBuilder(sample_thread).to_graphify_json()
    types = {n["node_type"] for n in data["nodes"]}
    assert "thread" in types
    assert "prompt" in types
    assert "enhancement" in types
    assert "issue" in types


def test_summary_counts(sample_thread: ThreadContext):
    data = GraphBuilder(sample_thread).to_graphify_json()
    assert data["summary"]["user_prompt"] == 1
    assert data["summary"]["enhancement_request"] == 1


def test_pipeline_roundtrip(tmp_path: Path, sample_thread: ThreadContext):
    pipe = ContextPipeline(tmp_path)
    pipe.save_thread(sample_thread)
    graph_path = pipe.build_graph(sample_thread.thread_id)
    assert graph_path.exists()
    loaded = json.loads(graph_path.read_text())
    assert loaded["graph"]["thread_id"] == sample_thread.thread_id


def test_prompt_history_chain_in_graph(sample_thread: ThreadContext):
    t = ThreadContext(thread_id="prompt-chain", title="Prompt chain")
    for content in ("Initial ask", "Follow-up one", "Follow-up two"):
        t.add_event(ContextEvent(kind=ContextKind.USER_PROMPT, content=content))

    data = GraphBuilder(t).to_graphify_json()
    hub = [n for n in data["nodes"] if n.get("node_type") == "prompt_hub"]
    assert len(hub) == 1
    assert hub[0]["label"] == "Prompt history"

    relations = {l.get("relation") for l in data["links"]}
    assert "has_prompt_history" in relations
    assert "has_prompt" in relations
    assert "next_prompt" in relations
    assert "next_turn" in relations

    prompt_nodes = [n for n in data["nodes"] if n.get("node_type") == "prompt"]
    assert len(prompt_nodes) == 3
    labels = [n["label"] for n in prompt_nodes]
    assert any("(initial)" in lb for lb in labels)
    assert any("v2" in lb or "v3" in lb for lb in labels)


def test_script_version_chain_in_graph(tmp_path: Path):
    script = tmp_path / "a.py"
    script.write_text("base\n", encoding="utf-8")
    thread_id = "chain-thread"
    thread = ThreadContext(thread_id=thread_id, title="Script chain", workspace_path=str(tmp_path))
    thread.add_event(
        ContextEvent(
            kind=ContextKind.FILE_UPLOADED,
            content=str(script),
            metadata={"path": str(script)},
        )
    )
    store = VersionStore(tmp_path)
    v1 = store.snapshot_file(thread_id, str(script), generation_id="g1")
    script.write_text("v2\n", encoding="utf-8")
    v2 = store.snapshot_file(thread_id, str(script), generation_id="g2")
    script.write_text("v3\n", encoding="utf-8")
    v3 = store.snapshot_file(thread_id, str(script), generation_id="g3")

    data = GraphBuilder(thread, workspace_root=tmp_path).to_graphify_json()
    version_nodes = [n for n in data["nodes"] if n.get("node_type") == "script_version"]
    assert len(version_nodes) == 3
    labels = [n["label"] for n in version_nodes]
    assert any("(base version)" in lb for lb in labels)
    assert any("a_17.Mar.2026" in lb or "a.py (a_" in lb for lb in labels)

    relations = {l.get("relation") for l in data["links"]}
    assert "has_script" in relations
    assert "next_version" in relations

    chain_links = [
        l for l in data["links"]
        if l.get("relation") == "next_version"
    ]
    assert len(chain_links) >= 2

    assert v1 and v2 and v3


def test_package_json_library_subnodes(tmp_path: Path):
    pkg = tmp_path / "package.json"
    pkg.write_text(
        '{"dependencies":{"react":"18.2.0"}}',
        encoding="utf-8",
    )
    thread_id = "lib-thread"
    thread = ThreadContext(thread_id=thread_id, title="Deps", workspace_path=str(tmp_path))
    store = VersionStore(tmp_path)
    store.snapshot_file(thread_id, str(pkg), generation_id="g1")

    data = GraphBuilder(thread, workspace_root=tmp_path).to_graphify_json()
    lib_nodes = [n for n in data["nodes"] if n.get("node_type") == "library"]
    assert any(n.get("library_name") == "react" for n in lib_nodes)
    assert any(l.get("relation") == "declares" for l in data["links"])


def test_enhancement_prompt_includes_constraints(tmp_path: Path, sample_thread: ThreadContext):
    pipe = ContextPipeline(tmp_path)
    pipe.save_thread(sample_thread)
    prompt = pipe.enhancement_prompt(sample_thread.thread_id)
    assert "OAuth2" in prompt
    assert "refresh tokens" in prompt
