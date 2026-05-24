"""Read user prompts from Cursor agent transcripts for backfill."""

from __future__ import annotations

import json
import re
from pathlib import Path

_USER_QUERY_RE = re.compile(
    r"<user_query>\s*(.*?)(?:</user_query>|$)",
    re.DOTALL | re.IGNORECASE,
)


def _text_from_message(message: object) -> str:
    if not isinstance(message, dict):
        return ""
    content = message.get("content")
    if isinstance(content, str):
        return content
    if not isinstance(content, list):
        return ""
    parts: list[str] = []
    for part in content:
        if isinstance(part, dict) and part.get("type") == "text":
            parts.append(str(part.get("text") or ""))
    return "\n".join(parts)


def find_transcript_path(thread_id: str) -> Path | None:
    """
    Locate agent-transcripts/{thread_id}/{thread_id}.jsonl under ~/.cursor/projects.
    When several projects share the same conversation id, prefer the largest transcript.
    """
    projects = Path.home() / ".cursor" / "projects"
    if not projects.is_dir():
        return None

    candidates: list[Path] = []
    direct = projects / "agent-transcripts" / thread_id / f"{thread_id}.jsonl"
    if direct.is_file():
        candidates.append(direct)
    for project_dir in projects.iterdir():
        if not project_dir.is_dir():
            continue
        candidate = (
            project_dir / "agent-transcripts" / thread_id / f"{thread_id}.jsonl"
        )
        if candidate.is_file():
            candidates.append(candidate)

    if not candidates:
        return None
    if len(candidates) == 1:
        return candidates[0]

    return max(candidates, key=lambda path: path.stat().st_size)


def extract_user_prompts(transcript_path: Path) -> list[str]:
    """Chronological unique user prompts from a Cursor agent transcript JSONL file."""
    prompts: list[str] = []
    seen: set[str] = set()

    for line in transcript_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or '"role"' not in line:
            continue
        try:
            obj = json.loads(line)
        except json.JSONDecodeError:
            continue
        if obj.get("role") != "user":
            continue
        text = _text_from_message(obj.get("message", {}))
        for match in _USER_QUERY_RE.finditer(text):
            content = match.group(1).strip()
            if len(content) < 10:
                continue
            key = content[:500]
            if key in seen:
                continue
            seen.add(key)
            prompts.append(content)

    return prompts
