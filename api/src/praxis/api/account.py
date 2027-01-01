"""Personal API tokens (API-02), access of MCP clients (MCP-11), incremental sync (API-03)
and export (API-07)."""

import csv
import io
import json
from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from praxis.api.comments import CommentOut
from praxis.api.deps import CurrentActor, Db
from praxis.api.filters import FilterOut
from praxis.api.schemas import LabelOut, ProjectOut, SectionOut, TaskOut
from praxis.auth import web_actor
from praxis.db import utcnow
from praxis.domain import sync, templates, tokens
from praxis.domain.actor import Actor
from praxis.domain.errors import NotFoundError
from praxis.mcp import oauth

router = APIRouter(tags=["account"])
WebActor = Annotated[Actor, Depends(web_actor)]


class TokenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(description="What the token is for, e.g. 'Home Assistant'")
    can_write: bool = True
    days: int | None = Field(None, description="Lifetime in days (1 to 366); none: no end")


class ApiTokenOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    prefix: str = Field(description="The first characters of the token")
    can_write: bool
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None


class NewApiTokenOut(ApiTokenOut):
    token: str = Field(description="The token itself, shown this once only")


@router.get("/tokens")
def list_tokens(actor: WebActor, db: Db) -> list[ApiTokenOut]:
    return [ApiTokenOut.model_validate(t) for t in tokens.list_tokens(db, actor)]


@router.post("/tokens", status_code=status.HTTP_201_CREATED)
def create_token(body: TokenIn, actor: WebActor, db: Db) -> NewApiTokenOut:
    """Creates a token; its value is in this answer only. Send it as
    `Authorization: Bearer <token>`."""
    token, secret = tokens.create_token(
        db, actor, body.name, can_write=body.can_write, days=body.days
    )
    db.commit()
    return NewApiTokenOut.model_validate(
        {**ApiTokenOut.model_validate(token).model_dump(), "token": secret}
    )


@router.delete("/tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_token(token_id: str, actor: WebActor, db: Db) -> None:
    tokens.revoke_token(db, actor, token_id)
    db.commit()


class ConnectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    client: str = Field(description="The name the app gave itself, e.g. 'Claude'")
    site: str | None = Field(description="Where it connected from, e.g. 'claude.ai' or 'localhost'")
    scopes: list[str] = Field(description="Among tasks:read, tasks:write and tasks:delete")
    created_at: datetime = Field(description="When the access was allowed")
    renewed_at: datetime = Field(description="The last use of the access, to the hour")


@router.get("/connections")
def list_connections(actor: WebActor, db: Db) -> list[ConnectionOut]:
    """The MCP clients allowed to use Praxito, such as Claude (MCP-11)."""
    return [ConnectionOut.model_validate(g) for g in oauth.list_grants(db, actor.user_id)]


@router.delete("/connections/{connection_id}", status_code=status.HTTP_204_NO_CONTENT)
def revoke_connection(connection_id: str, actor: WebActor, db: Db) -> None:
    """Ends the access at once; the client must ask for it again."""
    if all(g.id != connection_id for g in oauth.list_grants(db, actor.user_id)):
        raise NotFoundError(f"connection {connection_id} not found", field="connection_id")
    oauth.revoke_grant(db, connection_id)
    db.commit()


class Deleted(BaseModel):
    type: str
    id: str


class TemplateFullOut(BaseModel):
    id: str
    name: str
    content: templates.Content


class SyncOut(BaseModel):
    cursor: str = Field(description="Send it back as `since` next time")
    full: bool = Field(description="True: everything is listed; replace the local copy")
    projects: list[ProjectOut]
    sections: list[SectionOut]
    labels: list[LabelOut]
    filters: list[FilterOut]
    tasks: list[TaskOut] = Field(description="Open and completed tasks, not deleted ones")
    comments: list[CommentOut] = Field(description="Of tasks and projects, not deleted ones")
    templates: list[TemplateFullOut] = Field(description="Project templates, with their content")
    deleted: list[Deleted] = Field(description="Objects gone since the cursor (trash included)")


def _sync_out(db: Session, found: sync.Changes) -> SyncOut:
    return SyncOut(
        cursor=found.cursor,
        full=found.full,
        projects=[ProjectOut.model_validate(p) for p in found.projects],
        sections=[SectionOut.model_validate(s) for s in found.sections],
        labels=[LabelOut.model_validate(label) for label in found.labels],
        filters=[FilterOut.model_validate(f) for f in found.filters],
        tasks=TaskOut.many(db, found.tasks),
        comments=[CommentOut.model_validate(c) for c in found.comments],
        templates=[
            TemplateFullOut(id=t.id, name=t.name, content=templates.content(t))
            for t in found.templates
        ],
        deleted=[Deleted(type=kind, id=object_id) for kind, object_id in found.deleted],
    )


@router.get("/sync")
def sync_changes(
    actor: CurrentActor,
    db: Db,
    since: str | None = Query(None, description="The cursor of the previous sync"),
    completed: bool = Query(
        True,
        description="False: no template nor completed task; a task that gets completed "
        "is listed in `deleted`",
    ),
) -> SyncOut:
    """Incremental sync: without `since`, every object; with it, only the objects
    changed since then, and the ids of those deleted. Everything in a deleted project
    goes with it, and a deleted label leaves its tasks, without being listed."""
    return _sync_out(db, sync.changes(db, actor, since, completed=completed))


CSV_COLUMNS = [
    "id",
    "ref",
    "content",
    "description",
    "project",
    "section",
    "parent_id",
    "priority",
    "due_date",
    "due_time",
    "due_timezone",
    "recurrence",
    "deadline_date",
    "duration_minutes",
    "labels",
    "is_completed",
    "completed_at",
    "created_at",
]


@router.get(
    "/export",
    responses={200: {"content": {"application/json": {}, "text/csv": {}}}},
    response_class=Response,
)
def export(actor: CurrentActor, db: Db, format: Literal["json", "csv"] = "json") -> Response:
    """Every object as one JSON document, or the tasks as CSV (API-07), to download."""
    found = sync.changes(db, actor)
    stamp = f"{utcnow():%Y-%m-%d}"
    if format == "json":
        data = _sync_out(db, found).model_dump(mode="json", exclude={"cursor", "full", "deleted"})
        body = json.dumps(
            {"exported_at": utcnow().isoformat(), **data}, ensure_ascii=False, indent=1
        )
        return Response(
            body,
            media_type="application/json",
            headers={"Content-Disposition": f'attachment; filename="praxis-{stamp}.json"'},
        )
    names = {p.id: p.name for p in found.projects} | {s.id: s.name for s in found.sections}
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(CSV_COLUMNS)
    for task in found.tasks:
        writer.writerow(
            [
                task.id,
                task.ref,
                task.content,
                task.description,
                names.get(task.project_id, ""),
                names.get(task.section_id or "", ""),
                task.parent_id or "",
                f"p{task.priority}",
                task.due_date or "",
                f"{task.due_time:%H:%M}" if task.due_time else "",
                task.due_timezone or "",
                task.recurrence_text or "",
                task.deadline_date or "",
                task.duration_minutes or "",
                " ".join(sorted(label.name for label in task.labels)),
                "yes" if task.is_completed else "no",
                task.completed_at.isoformat() if task.completed_at else "",
                task.created_at.isoformat(),
            ]
        )
    return Response(
        # A byte order mark, so that spreadsheet apps read the file as UTF-8.
        "\ufeff" + out.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="praxis-tasks-{stamp}.csv"'},
    )
