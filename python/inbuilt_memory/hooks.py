"""Cursor hook entrypoint — auto-capture all thread context types."""

from __future__ import annotations

import json
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

from inbuilt_memory.models import ContextEvent, ContextKind, ThreadContext
from inbuilt_memory.pipeline import ContextPipeline
from inbuilt_memory.versioning import VersionStore


def _workspace(payload: dict) -> str:
    roots = payload.get("workspace_roots") or []
    if roots:
        return roots[0]
    return os.environ.get("CURSOR_PROJECT_DIR") or os.environ.get("CLAUDE_PROJECT_DIR") or "."


def _thread_id(payload: dict) -> str:
    return (
        payload.get("conversation_id")
        or payload.get("session_id")
        or os.environ.get("INBUILT_MEMORY_THREAD_ID")
        or "default"
    )


def _maybe_version_file(
    workspace: str,
    thread_id: str,
    file_path: str | None,
    generation_id: str | None,
    source: str,
) -> str | None:
    if not file_path:
        return None
    return VersionStore(workspace).snapshot_file(
        str(thread_id), file_path, generation_id=generation_id, source=source
    )


def _ingest(
    workspace: str,
    thread_id: str,
    kind: ContextKind,
    content: str,
    metadata: dict | None = None,
) -> None:
    if not content or not content.strip():
        return
    pipe = ContextPipeline(workspace)
    thread = pipe.load_thread(str(thread_id))
    if kind == ContextKind.USER_PROMPT and content:
        thread.title = content[:80] + ("…" if len(content) > 80 else "")
    pipe.save_thread(thread)
    pipe.ingest_event(
        str(thread_id),
        ContextEvent(kind=kind, content=content[:50000], metadata=metadata or {}),
    )
    pipe.build_graph(str(thread_id))


def handle_session_start(payload: dict) -> dict:
    workspace = _workspace(payload)
    thread_id = payload.get("session_id") or payload.get("conversation_id") or "default"
    pipe = ContextPipeline(workspace)
    thread = ThreadContext(
        thread_id=str(thread_id),
        workspace_path=workspace,
        title=f"Session {str(thread_id)[:8]}",
        created_at=datetime.now(timezone.utc).isoformat(),
    )
    pipe.save_thread(thread)
    pipe.build_graph(str(thread_id))
    prompt = pipe.enhancement_prompt(str(thread_id))
    ctx = ""
    if len(prompt) > 400:
        ctx = prompt[:400] + "\n…"
    elif prompt.strip():
        ctx = prompt
    return {
        "env": {
            "INBUILT_MEMORY_THREAD_ID": str(thread_id),
            "INBUILT_MEMORY_WORKSPACE": workspace,
        },
        "additional_context": (
            "InbuiltMemory is tracking this thread. Prior constraints, decisions, "
            "and enhancement requests are loaded when available.\n" + ctx
        ).strip(),
    }


_TAG_PREFIXES: list[tuple[str, ContextKind]] = [
    ("#decision:", ContextKind.DECISION),
    ("#constraint:", ContextKind.CONSTRAINT),
    ("#enhancement:", ContextKind.ENHANCEMENT_REQUEST),
    ("#accepted:", ContextKind.ACCEPTED_CHANGE),
    ("#rejected:", ContextKind.REJECTED_CHANGE),
    ("#issue:", ContextKind.KNOWN_ISSUE),
    ("#future:", ContextKind.FUTURE_IMPROVEMENT),
]


def _ingest_tagged_lines(workspace: str, thread_id: str, prompt: str) -> None:
    for line in prompt.splitlines():
        stripped = line.strip()
        lower = stripped.lower()
        for prefix, kind in _TAG_PREFIXES:
            if lower.startswith(prefix):
                _ingest(workspace, thread_id, kind, stripped[len(prefix) :].strip())
                break


def handle_before_submit_prompt(payload: dict) -> dict:
    workspace = _workspace(payload)
    thread_id = _thread_id(payload)
    prompt = payload.get("prompt") or ""
    _ingest(workspace, thread_id, ContextKind.USER_PROMPT, prompt)
    _ingest_tagged_lines(workspace, thread_id, prompt)
    for att in payload.get("attachments") or []:
        if att.get("type") == "file" and att.get("file_path"):
            _ingest(
                workspace,
                thread_id,
                ContextKind.FILE_UPLOADED,
                att["file_path"],
                {"path": att["file_path"]},
            )
    return {"continue": True}


def handle_after_agent_response(payload: dict) -> dict:
    workspace = _workspace(payload)
    thread_id = _thread_id(payload)
    text = payload.get("text") or payload.get("response") or ""
    _ingest(workspace, thread_id, ContextKind.ASSISTANT_RESPONSE, text)
    return {}


def handle_after_file_edit(payload: dict) -> dict:
    workspace = _workspace(payload)
    thread_id = _thread_id(payload)
    path = payload.get("file_path") or ""
    edits = payload.get("edits") or []
    gen = payload.get("generation_id")
    vid = _maybe_version_file(workspace, thread_id, path, gen, "afterFileEdit")
    summary = f"Edited {path} ({len(edits)} change(s))"
    meta: dict = {"file_path": path, "edits": len(edits)}
    if vid:
        meta["version_id"] = vid
    _ingest(workspace, thread_id, ContextKind.CODE_GENERATED, summary, meta)
    return {}


def handle_post_tool_use(payload: dict) -> dict:
    tool = payload.get("tool_name") or ""
    if tool not in ("Write", "StrReplace", "EditNotebook"):
        return {}
    workspace = _workspace(payload)
    thread_id = _thread_id(payload)
    tool_input = payload.get("tool_input") or {}
    path = tool_input.get("path") or tool_input.get("file_path") or tool_input.get("target_notebook") or ""
    gen = payload.get("generation_id")
    vid = _maybe_version_file(workspace, thread_id, path, gen, "postToolUse")
    meta: dict = {"tool": tool, "path": path}
    if vid:
        meta["version_id"] = vid
    _ingest(
        workspace,
        thread_id,
        ContextKind.ACCEPTED_CHANGE,
        f"{tool}: {path}",
        meta,
    )
    return {}


def handle_session_end(payload: dict) -> dict:
    workspace = _workspace(payload)
    thread_id = _thread_id(payload)
    VersionStore(workspace).close_generation(str(thread_id))
    return {}


def handle_workspace_open(payload: dict) -> dict:
    from inbuilt_memory.ensure_hooks import ensure_user_hooks

    ext_env = os.environ.get("INBUILT_MEMORY_EXTENSION") or os.environ.get(
        "INBUILT_MEMORY_REPO"
    )
    if ext_env and os.path.isfile(os.path.join(ext_env, "package.json")):
        ensure_user_hooks(Path(ext_env))
        workspace = _workspace(payload)
        ContextPipeline(workspace)  # ensure .inbuilt-memory exists
        return {"pluginPaths": [os.path.abspath(ext_env)]}
    repo = ext_env or _find_repo_root()
    ensure_user_hooks(Path(repo))
    for rel in ("packages/cursor-extension", "packages/vscode-extension"):
        ext = os.path.join(repo, rel)
        if os.path.isdir(ext) and os.path.isfile(os.path.join(ext, "package.json")):
            workspace = _workspace(payload)
            ContextPipeline(workspace)
            return {"pluginPaths": [os.path.abspath(ext)]}
    return {}


def _find_repo_root() -> str:
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.abspath(os.path.join(here, "..", ".."))


HANDLERS = {
    "sessionStart": handle_session_start,
    "sessionEnd": handle_session_end,
    "beforeSubmitPrompt": handle_before_submit_prompt,
    "afterAgentResponse": handle_after_agent_response,
    "afterFileEdit": handle_after_file_edit,
    "postToolUse": handle_post_tool_use,
    "workspaceOpen": handle_workspace_open,
}


def dispatch(payload: dict) -> dict:
    event = payload.get("hook_event_name") or ""
    handler = HANDLERS.get(event)
    if not handler:
        return {}
    return handler(payload)


def main() -> int:
    try:
        raw = sys.stdin.read()
        if not raw.strip():
            print("{}")
            return 0
        payload = json.loads(raw)
        result = dispatch(payload)
        print(json.dumps(result) if result else "{}")
        return 0
    except Exception as exc:
        log = Path.home() / ".cursor" / "hooks" / "inbuilt-memory.log"
        log.parent.mkdir(parents=True, exist_ok=True)
        with log.open("a", encoding="utf-8") as f:
            f.write(f"{datetime.now(timezone.utc).isoformat()} ERROR: {exc}\n")
        print("{}")
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
