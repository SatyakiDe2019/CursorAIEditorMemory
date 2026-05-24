"""CLI for InbuiltMemory."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from inbuilt_memory.models import ContextEvent, ContextKind
from inbuilt_memory.pipeline import ContextPipeline


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="inbuilt-memory",
        description="Capture AI thread context into knowledge graphs",
    )
    parser.add_argument(
        "-w",
        "--workspace",
        default=".",
        help="Workspace root (default: cwd)",
    )
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_init = sub.add_parser("init", help="Initialize .inbuilt-memory in workspace")
    p_init.set_defaults(func=_cmd_init)

    p_add = sub.add_parser("add", help="Add a context event")
    p_add.add_argument("thread_id")
    p_add.add_argument(
        "--kind",
        required=True,
        choices=[k.value for k in ContextKind],
    )
    p_add.add_argument("--content", required=True)
    p_add.add_argument("--meta", default="{}", help="JSON metadata")
    p_add.set_defaults(func=_cmd_add)

    p_build = sub.add_parser("build", help="Build graph.json for a thread")
    p_build.add_argument("thread_id")
    p_build.add_argument("--graphify", action="store_true")
    p_build.set_defaults(func=_cmd_build)

    p_prompt = sub.add_parser("prompt", help="Print enhancement prompt")
    p_prompt.add_argument("thread_id")
    p_prompt.set_defaults(func=_cmd_prompt)

    p_import = sub.add_parser("import", help="Import thread JSON file")
    p_import.add_argument("path")
    p_import.set_defaults(func=_cmd_import)

    p_serve = sub.add_parser("serve", help="Start API server")
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=9477)
    p_serve.set_defaults(func=_cmd_serve)

    p_ver = sub.add_parser("versions", help="List or restore versioned scripts")
    p_ver_sub = p_ver.add_subparsers(dest="ver_cmd", required=True)

    p_ver_list = p_ver_sub.add_parser("list", help="List versions for a thread")
    p_ver_list.add_argument("thread_id")
    p_ver_list.set_defaults(func=_cmd_versions_list)

    p_ver_restore = p_ver_sub.add_parser("restore", help="Restore a version")
    p_ver_restore.add_argument("thread_id")
    p_ver_restore.add_argument("version_id", help="e.g. 2026-05-17T14-30-45_v3")
    p_ver_restore.add_argument("--file", help="Restore only this relative path")
    p_ver_restore.set_defaults(func=_cmd_versions_restore)

    args = parser.parse_args(argv)
    return args.func(args)


def _cmd_init(args: argparse.Namespace) -> int:
    pipe = ContextPipeline(args.workspace)
    print(f"Initialized at {pipe.storage}")
    return 0


def _cmd_add(args: argparse.Namespace) -> int:
    pipe = ContextPipeline(args.workspace)
    meta = json.loads(args.meta)
    event = ContextEvent(
        kind=ContextKind(args.kind),
        content=args.content,
        metadata=meta,
    )
    thread = pipe.ingest_event(args.thread_id, event)
    pipe.build_graph(args.thread_id)
    print(f"Added {event.kind.value} to {thread.thread_id} ({len(thread.events)} events)")
    return 0


def _cmd_build(args: argparse.Namespace) -> int:
    pipe = ContextPipeline(args.workspace)
    if args.graphify:
        pipe.export_corpus(args.thread_id)
    path = pipe.build_graph(args.thread_id, use_graphify=args.graphify)
    print(path)
    return 0


def _cmd_prompt(args: argparse.Namespace) -> int:
    pipe = ContextPipeline(args.workspace)
    print(pipe.enhancement_prompt(args.thread_id))
    return 0


def _cmd_import(args: argparse.Namespace) -> int:
    from inbuilt_memory.models import ThreadContext

    pipe = ContextPipeline(args.workspace)
    data = Path(args.path).read_text(encoding="utf-8")
    thread = ThreadContext.model_validate_json(data)
    pipe.save_thread(thread)
    pipe.export_corpus(thread.thread_id)
    path = pipe.build_graph(thread.thread_id)
    print(path)
    return 0


def _cmd_serve(args: argparse.Namespace) -> int:
    from inbuilt_memory.api import run_server

    run_server(args.workspace, host=args.host, port=args.port)
    return 0


def _cmd_versions_list(args: argparse.Namespace) -> int:
    from inbuilt_memory.versioning import VersionStore

    store = VersionStore(args.workspace)
    for v in store.list_versions(args.thread_id):
        files = ", ".join(v.get("files", [])[:3])
        extra = "…" if len(v.get("files", [])) > 3 else ""
        print(f"{v['id']}  ({len(v.get('files', []))} files)  {files}{extra}")
    return 0


def _cmd_versions_restore(args: argparse.Namespace) -> int:
    from inbuilt_memory.versioning import VersionStore

    store = VersionStore(args.workspace)
    restored = store.restore_version(args.thread_id, args.version_id, args.file)
    if not restored:
        print("Nothing restored.", file=sys.stderr)
        return 1
    for p in restored:
        print(f"Restored: {p}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
