"""Activity log (SUI-01), completed tasks (SUI-02) and the MCP call journal (MCP-13)."""

from datetime import date, datetime, time, timedelta
from typing import Any

from fastapi import APIRouter, Query
from pydantic import BaseModel, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskOut
from praxis.domain import activity, views

router = APIRouter(tags=["activity"])


class ActivityOut(BaseModel):
    id: str
    occurred_at: datetime
    object_type: str
    object_id: str
    action: str
    origin: str = Field(description="web, api, mcp, cli or system")
    client: str | None = Field(description="The MCP client or API token, when known")
    title: str | None = Field(description="The object's title or name, as the event saw it")
    before: dict[str, Any] | None
    after: dict[str, Any] | None


class McpCallOut(BaseModel):
    id: str
    occurred_at: datetime
    client: str | None
    tool: str
    arguments: str
    ok: bool
    error: str | None
    duration_ms: int


@router.get("/activity")
def list_activity(
    actor: CurrentActor,
    db: Db,
    object_type: str | None = Query(None, description="task, project, section, label or filter"),
    object_id: str | None = None,
    origin: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
    before_id: str | None = Query(None, description="The last id of the previous page"),
    limit: int = Query(100, ge=1, le=500),
) -> list[ActivityOut]:
    """Changes, latest first, with their origin (SUI-01)."""
    events = activity.list_events(
        db,
        actor,
        object_type=object_type,
        object_id=object_id,
        origin=origin,
        since=since,
        until=until,
        before_id=before_id,
        limit=limit,
    )
    names = activity.titles(db, events)
    return [
        ActivityOut(
            id=e.id,
            occurred_at=e.occurred_at,
            object_type=e.object_type,
            object_id=e.object_id,
            action=e.action,
            origin=e.origin,
            client=e.client,
            title=names[e.id],
            before=e.before,
            after=e.after,
        )
        for e in events
    ]


@router.get("/mcp-calls")
def list_mcp_calls(
    actor: CurrentActor,
    db: Db,
    before_id: str | None = Query(None, description="The last id of the previous page"),
    limit: int = Query(100, ge=1, le=500),
) -> list[McpCallOut]:
    """Every MCP tool call, latest first (MCP-13)."""
    calls = activity.list_mcp_calls(db, actor, before_id=before_id, limit=limit)
    return [McpCallOut.model_validate(c, from_attributes=True) for c in calls]


@router.get("/views/completed")
def completed(
    actor: CurrentActor,
    db: Db,
    start: date | None = None,
    days: int = Query(7, ge=1, le=366),
    project_id: str | None = None,
) -> list[TaskOut]:
    """Tasks completed over `days` days ending today (or from `start`), latest first
    (SUI-02)."""
    zone = views.user_zone(db, actor)
    first = start or views.today(db, actor) - timedelta(days=days - 1)
    since = datetime.combine(first, time.min, zone)
    until = datetime.combine(first + timedelta(days=days), time.min, zone)
    found = views.completed_tasks(db, actor, since=since, until=until, project_id=project_id)
    return TaskOut.many(db, found)
