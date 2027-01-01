"""Incremental sync (API-03) and export (API-07): every object of a user, or those
changed since a cursor.

The cursor is the time the previous sync started. Changes are found in the activity
log, and in `updated_at` for the objects that change along with another one (the
sub-tasks of a moved task, the tasks renumbered around it). A margin of OVERLAP covers a
change written just before that time but committed after it. An object may thus come
twice: clients apply changes by id, so that is harmless.

Two deletions carry others that are not listed, as nothing of them is left here: with a
project go its sections, tasks and comments, and a label leaves every task.
"""

from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import or_, select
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


def _all(session: Session, actor: Actor, kind: str, completed: bool) -> list[Any]:
    model = MODELS[kind]
    query = select(model).where(model.owner_id == actor.user_id)
    if model in TRASHABLE:
        query = query.where(model.deleted_at.is_(None))
    if model is Comment:  # those of a task in the trash are gone with it
        query = query.outerjoin(Task, Task.id == Comment.task_id).where(Task.deleted_at.is_(None))
    if model in TRASHABLE and not completed:
        # Not true for the comments of a project, which have no task.
        query = query.where(Task.is_completed.is_not(True))
    return list(session.scalars(query.order_by(model.id)))


def _touched(session: Session, actor: Actor, after: datetime) -> dict[str, set[str]]:
    """Ids of the objects changed since `after`, by kind."""
    ids: dict[str, set[str]] = {kind: set() for kind in MODELS}
    events = session.execute(
        select(ActivityEvent.object_type, ActivityEvent.object_id, ActivityEvent.before).where(
            ActivityEvent.owner_id == actor.user_id, ActivityEvent.occurred_at >= after
        )
    )
    relatives: set[str] = set()  # tasks whose counters may have changed
    for kind, object_id, before in events:
        if kind not in MODELS:
            continue
        ids[kind].add(object_id)
        if kind == "task" and before and before.get("parent_id"):
            relatives.add(before["parent_id"])
    for kind, model in MODELS.items():
        ids[kind].update(
            session.scalars(
                select(model.id).where(model.owner_id == actor.user_id, model.updated_at >= after)
            )
        )
    if ids["label"]:  # tasks show the names of their labels
        ids["task"].update(
            session.scalars(select(Task.id).where(Task.labels.any(Label.id.in_(ids["label"]))))
        )
    if ids["task"]:
        # A task back from the trash, or reopened, comes back with its comments.
        ids["comment"].update(
            session.scalars(
                select(Comment.id).where(
                    Comment.task_id.in_(ids["task"]), Comment.deleted_at.is_(None)
                )
            )
        )
    if ids["comment"]:
        relatives.update(
            task_id
            for task_id in session.scalars(
                select(Comment.task_id).where(Comment.id.in_(ids["comment"]))
            )
            if task_id
        )
    family = session.execute(
        select(Task.id, Task.parent_id).where(
            or_(Task.id.in_(ids["task"]), Task.parent_id.in_(ids["task"]))
        )
    )
    for task_id, parent_id in family:
        relatives.update({task_id, parent_id or task_id})
    ids["task"] |= relatives
    return ids


def changes(
    session: Session, actor: Actor, since: str | None = None, *, completed: bool = True
) -> Changes:
    """Everything (without `since`), or what changed since that cursor. Tasks in the
    trash count as deleted.

    Without `completed`, for a copy of what is still to do: completed tasks count as
    deleted too, with their comments, and templates are left out.
    """
    started = utcnow()
    result = Changes(cursor=started.isoformat(), full=since is None)
    kinds = [kind for kind in MODELS if completed or kind != "template"]
    if since is None:
        for kind in kinds:
            getattr(result, f"{kind}s").extend(_all(session, actor, kind, completed))
        return result
    touched = _touched(session, actor, _parse(since) - OVERLAP)
    kept: set[str] = set()
    for kind in kinds:
        model = MODELS[kind]
        found: dict[str, Any] = {
            obj.id: obj
            for obj in session.scalars(
                select(model).where(model.owner_id == actor.user_id, model.id.in_(touched[kind]))
            )
        }
        for object_id in sorted(touched[kind]):
            obj = found.get(object_id)
            if (
                obj is None
                or (isinstance(obj, TRASHABLE) and obj.deleted_at is not None)
                or (isinstance(obj, Task) and obj.is_completed and not completed)
                # Tasks come first: every task of these comments was looked at above.
                or (isinstance(obj, Comment) and obj.task_id and obj.task_id not in kept)
            ):
                result.deleted.append((kind, object_id))
            else:
                getattr(result, f"{kind}s").append(obj)
                if kind == "task":
                    kept.add(object_id)
    return result
