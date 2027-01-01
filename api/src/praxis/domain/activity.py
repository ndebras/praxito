"""Activity log (SUI-01): one append-only event per change."""

from datetime import date, datetime, time
from typing import Any

from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from praxis.db import Base, utcnow
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.models import (
    ActivityEvent,
    Comment,
    Filter,
    Label,
    McpCall,
    Project,
    Section,
    Task,
    Template,
)

Snapshot = dict[str, Any]
OBJECT_TYPES = {
    "tasks": "task",
    "projects": "project",
    "labels": "label",
    "sections": "section",
    "filters": "filter",
    "comments": "comment",
    "templates": "template",
}


def json_safe(value: Any) -> Any:
    if isinstance(value, datetime | date | time):
        return value.isoformat()
    return value


def snapshot(obj: Base) -> Snapshot:
    """The object's column values, JSON-safe (relationships are added by callers)."""
    return {
        attr.key: json_safe(getattr(obj, attr.key))
        for attr in inspect(obj).mapper.column_attrs
        if attr.key not in ("owner_id", "created_at", "updated_at", "auto_sent_for")
    }


def diff(before: Snapshot, after: Snapshot) -> tuple[Snapshot, Snapshot]:
    changed = [key for key in after if before.get(key) != after[key]]
    return {k: before.get(k) for k in changed}, {k: after[k] for k in changed}


def record(
    actor: Actor,
    obj: Base,
    action: str,
    *,
    before: Snapshot | None = None,
    after: Snapshot | None = None,
) -> ActivityEvent:
    now = utcnow()
    event = ActivityEvent(
        owner_id=actor.user_id,
        occurred_at=actor.at or now,
        recorded_at=now,
        object_type=OBJECT_TYPES[type(obj).__tablename__],
        object_id=obj.id,  # type: ignore[attr-defined]
        action=action,
        origin=actor.origin,
        client=actor.client,
        before=before,
        after=after,
    )
    session = inspect(obj).session
    if session is None:
        raise RuntimeError("record() needs an object attached to a session")
    session.add(event)
    return event


def title(event: ActivityEvent) -> str | None:
    """The object's title or name as the event saw it, when it carries one."""
    for state in (event.after, event.before):
        if state:
            for key in ("content", "name"):
                if isinstance(state.get(key), str):
                    return str(state[key])
    return None


def titles(session: Session, events: list[ActivityEvent]) -> dict[str, str | None]:
    """Each event's title (by event id): as the event saw it, or else the object's
    current title or name."""
    found = {event.id: title(event) for event in events}
    missing: dict[str, set[str]] = {}
    for event in events:
        if found[event.id] is None:
            missing.setdefault(event.object_type, set()).add(event.object_id)
    current: dict[str, str] = {}
    columns: dict[str, tuple[Any, Any]] = {
        "task": (Task.id, Task.content),
        "project": (Project.id, Project.name),
        "section": (Section.id, Section.name),
        "label": (Label.id, Label.name),
        "filter": (Filter.id, Filter.name),
        "comment": (Comment.id, Comment.content),
        "template": (Template.id, Template.name),
    }
    for kind, ids in missing.items():
        key, name = columns[kind]
        for object_id, value in session.execute(select(key, name).where(key.in_(ids))):
            current[object_id] = value
    return {event.id: found[event.id] or current.get(event.object_id) for event in events}


def list_events(
    session: Session,
    actor: Actor,
    *,
    object_type: str | None = None,
    object_id: str | None = None,
    origin: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    before_id: str | None = None,
    limit: int = 100,
) -> list[ActivityEvent]:
    """Events of the user, latest first. `before_id` pages: events older than that one
    (ids grow with time)."""
    if object_type is not None and object_type not in OBJECT_TYPES.values():
        raise InvalidError(
            f"unknown object type {object_type!r}",
            field="object_type",
            expected=", ".join(sorted(OBJECT_TYPES.values())),
        )
    query = select(ActivityEvent).where(ActivityEvent.owner_id == actor.user_id)
    if object_type is not None:
        query = query.where(ActivityEvent.object_type == object_type)
    if object_id is not None:
        query = query.where(ActivityEvent.object_id == object_id)
    if origin is not None:
        query = query.where(ActivityEvent.origin == origin)
    if since is not None:
        query = query.where(ActivityEvent.occurred_at >= since)
    if until is not None:
        query = query.where(ActivityEvent.occurred_at < until)
    if before_id is not None:
        query = query.where(ActivityEvent.id < before_id)
    query = query.order_by(ActivityEvent.id.desc()).limit(limit)
    return list(session.scalars(query))


def list_mcp_calls(
    session: Session, actor: Actor, *, before_id: str | None = None, limit: int = 100
) -> list[McpCall]:
    """MCP tool calls of the user (MCP-13), latest first."""
    query = select(McpCall).where(McpCall.owner_id == actor.user_id)
    if before_id is not None:
        query = query.where(McpCall.id < before_id)
    return list(session.scalars(query.order_by(McpCall.id.desc()).limit(limit)))
