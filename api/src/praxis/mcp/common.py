"""Shared plumbing of the MCP tools (MCP-06 to MCP-10).

Each tool checks the token's scope, runs one database transaction as the token's
owner (origin `mcp`, client named after the registered OAuth client) and answers
with a one-line summary followed by compact JSON. Business errors come back as tool
errors naming the field at fault and what was expected, so that Claude can fix its
call.
"""

import base64
import json
from collections.abc import Callable, Iterator, Sequence
from contextlib import contextmanager
from datetime import timedelta
from typing import Any
from zoneinfo import ZoneInfo

from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult, TextContent, ToolAnnotations
from sqlalchemy import delete
from sqlalchemy.orm import Session

from praxis.db import get_session_factory, utcnow
from praxis.domain import projects, sections, templates, views
from praxis.domain.actor import Actor
from praxis.domain.errors import DomainError
from praxis.mcp import oauth
from praxis.models import (
    Comment,
    Filter,
    IdempotencyKey,
    Label,
    Project,
    Section,
    Task,
    Template,
)

READ_ONLY = ToolAnnotations(read_only_hint=True, destructive_hint=False, open_world_hint=False)
# Writes that can be repeated safely (setting a value) and writes that cannot (creating).
IDEMPOTENT_WRITE = ToolAnnotations(
    read_only_hint=False, destructive_hint=False, idempotent_hint=True, open_world_hint=False
)
WRITE = ToolAnnotations(
    read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=False
)
DESTRUCTIVE = ToolAnnotations(
    read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False
)
MAX_BATCH = 50
IDEMPOTENCY_TTL = timedelta(hours=24)
PAGE_SIZE = 50


# Set by the stdio entry point: local runs act as this user with every scope.
_local_actor: Actor | None = None


def use_local_actor(actor: Actor | None) -> None:
    global _local_actor
    _local_actor = actor


def local_actor() -> Actor | None:
    return _local_actor


def actor_for(scope: str) -> Actor:
    """The token's owner, after checking that the token carries `scope`.

    Over stdio there is no token: the process already has the database, so it acts as
    the local user it was started for.
    """
    token = get_access_token()
    if token is None and _local_actor is not None:
        return _local_actor
    if token is None or token.subject is None:
        raise ToolError("not signed in: reconnect Praxito")
    if scope not in token.scopes:
        raise ToolError(f"this connection was not granted the {scope} scope: reconnect Praxito")
    return Actor(
        user_id=str(token.subject),
        origin="mcp",
        client=oauth.client_name(token.client_id) or token.client_id,
    )


@contextmanager
def transaction(scope: str) -> Iterator[tuple[Session, Actor]]:
    actor = actor_for(scope)
    with get_session_factory()() as session:
        try:
            yield session, actor
        except DomainError as error:
            session.rollback()
            hint = f" (field {error.field}" if error.field else ""
            if hint and error.expected:
                hint += f", expected {error.expected}"
            raise ToolError(error.message + (hint + ")" if hint else "")) from None
        session.commit()


def answer(summary: str, data: Any) -> CallToolResult:
    """A short sentence for the conversation, then the data as compact JSON."""
    compact = json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str)
    return CallToolResult(
        content=[TextContent(type="text", text=summary), TextContent(type="text", text=compact)]
    )


def object_names(session: Session, actor: Actor) -> dict[str, str]:
    """Names of projects and sections by id, archived ones included."""
    names = {p.id: p.name for p in projects.list_projects(session, actor, include_archived=True)}
    for section in sections.list_sections(session, actor, include_archived=True):
        names[section.id] = section.name
    return names


def task_json(task: Task, names: dict[str, str], zone: ZoneInfo) -> dict[str, Any]:
    """A task as Claude needs it: empty fields are left out, dates in the user's zone."""
    day, at = views.local_due(task, zone)
    due = None
    if day is not None:
        due = day.isoformat() + (f" {at:%H:%M}" if at is not None else "")
    data: dict[str, Any] = {
        "id": task.id,
        "ref": task.ref,
        "content": task.content,
        "project": names.get(task.project_id, task.project_id),
        "section": names.get(task.section_id, task.section_id) if task.section_id else None,
        "priority": f"p{task.priority}",
        "due": due,
        "recurrence": task.recurrence_text,
        "deadline": task.deadline_date.isoformat() if task.deadline_date else None,
        "duration_minutes": task.duration_minutes,
        "labels": [label.name for label in task.labels] or None,
        "parent_id": task.parent_id,
        "description": task.description or None,
        "completed": task.is_completed or None,
    }
    return {key: value for key, value in data.items() if value is not None}


def project_json(project: Project) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": project.id,
        "name": project.name,
        "parent_id": project.parent_id,
        "inbox": project.is_inbox or None,
        "favorite": project.is_favorite or None,
    }
    return {key: value for key, value in data.items() if value is not None}


def template_json(template: Template) -> dict[str, Any]:
    return {
        "id": template.id,
        "name": template.name,
        "tasks": templates.task_count(template),
        "dated": templates.has_dates(template),
    }


def section_json(section: Section, names: dict[str, str] | None = None) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": section.id,
        "name": section.name,
        "project": (names or {}).get(section.project_id, section.project_id),
        "description": section.description or None,
        "archived": section.is_archived or None,
    }
    return {key: value for key, value in data.items() if value is not None}


def label_json(label: Label) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": label.id,
        "name": label.name,
        "color": label.color,
        "favorite": label.is_favorite or None,
    }
    return {key: value for key, value in data.items() if value is not None}


def filter_json(saved: Filter) -> dict[str, Any]:
    data: dict[str, Any] = {
        "id": saved.id,
        "name": saved.name,
        "query": saved.query,
        "color": saved.color,
        "favorite": saved.is_favorite or None,
    }
    return {key: value for key, value in data.items() if value is not None}


def paginate[T](items: list[T], cursor: str | None, limit: int) -> tuple[list[T], str | None]:
    """One page of `items`; the cursor is opaque to the client."""
    start = 0
    if cursor:
        try:
            start = int(base64.urlsafe_b64decode(cursor.encode()).decode().removeprefix("o:"))
        except ValueError:
            raise ToolError("invalid cursor: pass next_cursor from the previous answer") from None
    limit = max(1, min(limit, PAGE_SIZE))
    end = start + limit
    following = base64.urlsafe_b64encode(f"o:{end}".encode()).decode() if end < len(items) else None
    return items[start:end], following


def each[T](items: Sequence[T], apply: Callable[[T], None]) -> None:
    """Applies a batch; the first failing item names its position and undoes the batch."""
    if len(items) > MAX_BATCH:
        raise ToolError(f"at most {MAX_BATCH} items per call, got {len(items)}: split the batch")
    for index, item in enumerate(items, start=1):
        try:
            apply(item)
        except DomainError as error:
            raise DomainError(
                f"item {index}: {error.message}; nothing was changed",
                field=error.field,
                expected=error.expected,
            ) from None


def write(
    scope: str,
    tool: str,
    idempotency_key: str | None,
    change: Callable[[Session, Actor], tuple[str, Any]],
) -> CallToolResult:
    """Runs a write in one transaction, at most once per idempotency key (24 hours)."""
    with transaction(scope) as (session, actor):
        if idempotency_key:
            session.execute(
                delete(IdempotencyKey).where(IdempotencyKey.created_at < utcnow() - IDEMPOTENCY_TTL)
            )
            done = session.get(IdempotencyKey, (actor.user_id, idempotency_key))
            if done is not None:
                if done.tool != tool:
                    raise ToolError(f"idempotency key already used by {done.tool}: use a new key")
                return answer(f"Already done with this idempotency key: {done.summary}", done.data)
        summary, data = change(session, actor)
        if idempotency_key:
            session.add(
                IdempotencyKey(
                    owner_id=actor.user_id,
                    key=idempotency_key,
                    tool=tool,
                    summary=summary,
                    data=json.loads(json.dumps(data, default=str)),
                )
            )
    return answer(summary, data)


def comment_json(comment: Comment, zone: ZoneInfo) -> dict[str, Any]:
    files = [{"name": a.name, "type": a.mime_type, "size": a.size} for a in comment.attachments]
    return {
        "id": comment.id,
        "at": f"{comment.created_at.astimezone(zone):%Y-%m-%d %H:%M}",
        "text": comment.content,
    } | ({"files": files} if files else {})
