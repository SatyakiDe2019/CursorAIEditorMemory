"""End-to-end pipeline: ingest events → graph → enhancement prompt."""

from __future__ import annotations

import json
from pathlib import Path

from inbuilt_memory.config import ensure_config
from inbuilt_memory.graph_builder import GraphBuilder
from inbuilt_memory.graphify_bridge import build_with_optional_graphify
from inbuilt_memory.models import ContextEvent, ContextKind, ThreadContext
from inbuilt_memory.transcript import extract_user_prompts, find_transcript_path


class ContextPipeline:
  """Manages per-workspace `.inbuilt-memory/` storage."""

  STORAGE_DIR = ".inbuilt-memory"

  def __init__(self, workspace_root: str | Path):
    self.root = Path(workspace_root).resolve()
    self.storage = self.root / self.STORAGE_DIR
    self.storage.mkdir(parents=True, exist_ok=True)
    self.threads_dir = self.storage / "threads"
    self.threads_dir.mkdir(parents=True, exist_ok=True)
    self.graphs_dir = self.storage / "graphs"
    self.graphs_dir.mkdir(parents=True, exist_ok=True)
    (self.storage / "versions").mkdir(parents=True, exist_ok=True)
    ensure_config(self.root)

  def thread_path(self, thread_id: str) -> Path:
    return self.threads_dir / f"{thread_id}.json"

  def graph_dir(self, thread_id: str) -> Path:
    return self.graphs_dir / thread_id

  def load_thread(self, thread_id: str) -> ThreadContext:
    path = self.thread_path(thread_id)
    if path.exists():
      try:
        return ThreadContext.model_validate_json(path.read_text(encoding="utf-8"))
      except Exception:
        return ThreadContext(
          thread_id=thread_id,
          workspace_path=str(self.root),
          title=f"Thread {thread_id[:8]}",
        )
    return ThreadContext(
      thread_id=thread_id,
      workspace_path=str(self.root),
      title=f"Thread {thread_id[:8]}",
    )

  def save_thread(self, thread: ThreadContext) -> Path:
    path = self.thread_path(thread.thread_id)
    path.write_text(thread.model_dump_json(indent=2), encoding="utf-8")
    return path

  def ingest_event(self, thread_id: str, event: ContextEvent) -> ThreadContext:
    thread = self.load_thread(thread_id)
    thread.add_event(event)
    self.save_thread(thread)
    return thread

  def backfill_user_prompts_from_transcript(self, thread_id: str) -> bool:
    """
    Add user_prompt events from Cursor agent transcript when hooks missed earlier turns.
    Returns True if any new events were added.
    """
    transcript = find_transcript_path(thread_id)
    if not transcript:
      return False

    transcript_prompts = extract_user_prompts(transcript)
    if not transcript_prompts:
      return False

    thread = self.load_thread(thread_id)
    existing = {
      e.content.strip()[:500]
      for e in thread.events
      if e.kind == ContextKind.USER_PROMPT
    }
    added = False
    for content in transcript_prompts:
      key = content.strip()[:500]
      if key in existing:
        continue
      thread.add_event(
        ContextEvent(kind=ContextKind.USER_PROMPT, content=content[:50000]),
      )
      existing.add(key)
      added = True

    if added:
      last = next(
        (e for e in reversed(thread.events) if e.kind == ContextKind.USER_PROMPT),
        None,
      )
      if last:
        thread.title = last.content[:80] + (
          "…" if len(last.content) > 80 else ""
        )
      self.save_thread(thread)
    return added

  def build_graph(
    self,
    thread_id: str,
    use_graphify: bool = False,
  ) -> Path:
    self.backfill_user_prompts_from_transcript(thread_id)
    thread = self.load_thread(thread_id)
    out = self.graph_dir(thread_id)
    corpus = out / "corpus"
    if corpus.exists():
      return build_with_optional_graphify(
        thread,
        out,
        corpus_dir=corpus,
        use_graphify=use_graphify,
        workspace_root=self.root,
      )
    builder = GraphBuilder(thread, workspace_root=self.root)
    return builder.write(out)

  def export_corpus(self, thread_id: str) -> Path:
    """Export thread events as markdown files for Graphify extract."""
    thread = self.load_thread(thread_id)
    corpus = self.graph_dir(thread_id) / "corpus"
    corpus.mkdir(parents=True, exist_ok=True)
    for i, event in enumerate(thread.events):
      fname = f"{i:04d}_{event.kind.value}.md"
      body = [
        f"# {event.kind.value.replace('_', ' ').title()}",
        "",
        f"**ID:** {event.id}",
        f"**Time:** {event.timestamp}",
        "",
        event.content,
        "",
      ]
      if event.metadata:
        body.extend(["## Metadata", "", "```json", json.dumps(event.metadata, indent=2), "```", ""])
      (corpus / fname).write_text("\n".join(body), encoding="utf-8")
    return corpus

  def enhancement_prompt(self, thread_id: str) -> str:
    """Produce a refinement prompt for the next enhancement pass."""
    thread = self.load_thread(thread_id)
    sections: list[str] = [
      "# Thread enhancement context",
      f"Thread: {thread.title} (`{thread_id}`)",
      "",
    ]

    def block(title: str, kind: ContextKind, limit: int = 8) -> None:
      items = thread.events_by_kind(kind)
      if not items:
        return
      sections.append(f"## {title}")
      for e in items[-limit:]:
        sections.append(f"- {e.content[:500]}")
      sections.append("")

    block("User prompts", ContextKind.USER_PROMPT)
    block("Assistant responses", ContextKind.ASSISTANT_RESPONSE, 4)
    block("Decisions made", ContextKind.DECISION)
    block("Constraints", ContextKind.CONSTRAINT)
    block("Enhancement requests", ContextKind.ENHANCEMENT_REQUEST)
    block("Accepted changes", ContextKind.ACCEPTED_CHANGE)
    block("Rejected changes", ContextKind.REJECTED_CHANGE)
    block("Known issues", ContextKind.KNOWN_ISSUE)
    block("Future improvements", ContextKind.FUTURE_IMPROVEMENT)
    block("Files uploaded", ContextKind.FILE_UPLOADED, 12)
    block("Code generated", ContextKind.CODE_GENERATED, 6)

    graph_path = self.graph_dir(thread_id) / "graph.json"
    if graph_path.exists():
      sections.append(f"## Knowledge graph\n\nGraph JSON: `{graph_path}`\n")
    return "\n".join(sections)
