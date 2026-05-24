"""Pydantic models for captured thread context."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any
from uuid import uuid4

from pydantic import BaseModel, Field


class ContextKind(str, Enum):
    USER_PROMPT = "user_prompt"
    ASSISTANT_RESPONSE = "assistant_response"
    FILE_UPLOADED = "file_uploaded"
    CODE_GENERATED = "code_generated"
    DECISION = "decision"
    CONSTRAINT = "constraint"
    ENHANCEMENT_REQUEST = "enhancement_request"
    ACCEPTED_CHANGE = "accepted_change"
    REJECTED_CHANGE = "rejected_change"
    KNOWN_ISSUE = "known_issue"
    FUTURE_IMPROVEMENT = "future_improvement"


class ContextEvent(BaseModel):
    id: str = Field(default_factory=lambda: str(uuid4()))
    kind: ContextKind
    content: str
    timestamp: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    metadata: dict[str, Any] = Field(default_factory=dict)
    related_ids: list[str] = Field(default_factory=list)


class ThreadContext(BaseModel):
    thread_id: str
    workspace_path: str = ""
    title: str = "Untitled thread"
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    updated_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    events: list[ContextEvent] = Field(default_factory=list)

    def add_event(self, event: ContextEvent) -> None:
        self.events.append(event)
        self.updated_at = datetime.now(timezone.utc).isoformat()

    def events_by_kind(self, kind: ContextKind) -> list[ContextEvent]:
        return [e for e in self.events if e.kind == kind]
