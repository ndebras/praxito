"""Incremental sync (API-03) and export (API-07): every object of a user, or those
changed since a cursor.

The cursor is the time the previous sync started. Changes are found in the activity
log; a margin of OVERLAP covers a change written just before that time but committed
after it. An object may thus come twice: clients apply changes by id, so that is
harmless.
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.models import ActivityEvent, Comment, Filter, Label, Project, Section, Task, Template

OVERLAP = timedelta(seconds=10)
MODELS: dict[str, Any] = {
    "project": Project,
    "section": Section,
    "label": Label,
    "filter": Filter,
    "task": Task,
    "comment": Comment,
    "template": Template,
}

TRASHABLE = (Task, Comment)


@dataclass
class Changes:
    cursor: str
    full: bool
    projects: list[Project] = field(default_factory=list)
    sections: list[Section] = field(default_factory=list)
    labels: list[Label] = field(default_factory=list)
    filters: list[Filter] = field(default_factory=list)
    tasks: list[Task] = field(default_factory=list)
    comments: list[Comment] = field(default_factory=list)
    templates: list[Template] = field(default_factory=list)
    deleted: list[tuple[str, str]] = field(default_factory=list)


def _parse(cursor: str) -> datetime:
    try:
        moment = datetime.fromisoformat(cursor)
    except ValueError:
        moment = None
    if moment is None or moment.tzinfo is None:
        raise InvalidError(
            "invalid sync cursor", field="since", expected="the cursor of the previous sync"
        )
    return moment


def _all(session: Session, actor: Actor, kind: str) -> list[Any]:
    model = MODELS[kind]
    query = select(model).where(model.owner_id == actor.user_id)
    if model in TRASHABLE:
        query = query.where(model.deleted_at.is_(None))
    if model is Comment:  # those of a task in the trash are gone with it
        query = query.outerjoin(Task, Task.id == Comment.task_id).where(Task.deleted_at.is_(None))
    return list(session.scalars(query.order_by(model.id)))


def changes(session: Session, actor: Actor, since: str | None = None) -> Changes:
    """Everything (without `since`), or what changed since that cursor. Tasks in the
    trash count as deleted."""
    started = utcnow()
    result = Changes(cursor=started.isoformat(), full=since is None)
    if since is None:
        for kind in MODELS:
            getattr(result, f"{kind}s").extend(_all(session, actor, kind))
        return result
    after = _parse(since) - OVERLAP
    touched = session.execute(
        select(ActivityEvent.object_type, ActivityEvent.object_id)
        .where(ActivityEvent.owner_id == actor.user_id, ActivityEvent.occurred_at >= after)
        .distinct()
    )
    ids: dict[str, set[str]] = {}
    for kind, object_id in touched:
        if kind in MODELS:
            ids.setdefault(kind, set()).add(object_id)
    for kind, wanted in ids.items():
        model = MODELS[kind]
        found: dict[str, Any] = {
            obj.id: obj
            for obj in session.scalars(
                select(model).where(model.owner_id == actor.user_id, model.id.in_(wanted))
            )
        }
        for object_id in sorted(wanted):
            obj = found.get(object_id)
            if obj is None or (isinstance(obj, TRASHABLE) and obj.deleted_at is not None):
                result.deleted.append((kind, object_id))
            else:
                getattr(result, f"{kind}s").append(obj)
    return result
