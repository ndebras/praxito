"""Comments on tasks and projects (ORG-08), in Markdown, oldest first.

A deleted comment stays 30 days in the database, so that it can be restored, then goes
with the trash. Comments of a task in the trash come back with it.
"""

from collections.abc import Sequence
from datetime import datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from praxis.db import new_id as make_id
from praxis.db import utcnow
from praxis.domain import activity, attachments, projects, tasks
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Comment

CONTENT_MAX = 15_000


def _clean(content: str, *, may_be_empty: bool = False) -> str:
    content = content.strip()
    if not content and not may_be_empty:
        raise InvalidError("a comment cannot be empty", field="content", expected="some text")
    if len(content) > CONTENT_MAX:
        raise InvalidError(
            f"a comment has at most {CONTENT_MAX} characters",
            field="content",
            expected=f"at most {CONTENT_MAX} characters",
        )
    return content


def _snapshot(comment: Comment) -> activity.Snapshot:
    files = [{"id": a.id, "name": a.name} for a in comment.attachments]
    return activity.snapshot(comment) | {"attachments": files}


def _check_target(
    session: Session, actor: Actor, task_id: str | None, project_id: str | None
) -> tuple[str | None, str | None]:
    """The ids of the target: a task may be given by its short reference."""
    if (task_id is None) == (project_id is None):
        raise InvalidError(
            "a comment is on a task or on a project", field="task_id", expected="one of the two"
        )
    if task_id is not None:
        return tasks.get_task(session, actor, task_id).id, None
    return None, projects.get_project(session, actor, project_id or "").id


def get_comment(
    session: Session, actor: Actor, comment_id: str, *, deleted: bool = False
) -> Comment:
    comment = session.get(Comment, comment_id)
    if (
        comment is None
        or comment.owner_id != actor.user_id
        or (comment.deleted_at is not None) != deleted
    ):
        raise NotFoundError(f"comment {comment_id} not found", field="comment_id")
    return comment


def list_comments(
    session: Session, actor: Actor, *, task_id: str | None = None, project_id: str | None = None
) -> list[Comment]:
    """Comments of a task, or of a project itself (not of its tasks)."""
    task_id, project_id = _check_target(session, actor, task_id, project_id)
    query = select(Comment).where(
        Comment.owner_id == actor.user_id,
        Comment.deleted_at.is_(None),
        Comment.task_id == task_id if task_id else Comment.project_id == project_id,
    )
    return list(session.scalars(query.order_by(Comment.created_at, Comment.id)))


def comment_counts(session: Session, task_ids: Sequence[str]) -> dict[str, int]:
    """Number of comments of each task that has some."""
    rows = session.execute(
        select(Comment.task_id, func.count())
        .where(Comment.task_id.in_(task_ids), Comment.deleted_at.is_(None))
        .group_by(Comment.task_id)
    )
    return {task_id: count for task_id, count in rows if task_id is not None}


def add_comment(
    session: Session,
    actor: Actor,
    content: str,
    *,
    task_id: str | None = None,
    project_id: str | None = None,
    attachment_ids: Sequence[str] = (),
    new_id: str | None = None,
) -> Comment:
    """The text may be empty when the comment carries files. `new_id` is the id a device
    gave it offline."""
    task_id, project_id = _check_target(session, actor, task_id, project_id)
    files = attachments.take(session, actor, attachment_ids)
    now = actor.at or utcnow()
    comment = Comment(
        id=new_id or make_id(),
        owner_id=actor.user_id,
        task_id=task_id,
        project_id=project_id,
        content=_clean(content, may_be_empty=bool(files)),
        attachments=files,
        created_at=now,
        updated_at=now,  # later than created_at means edited
    )
    session.add(comment)
    session.flush()
    activity.record(actor, comment, "created", after=_snapshot(comment))
    return comment


def update_comment(
    session: Session,
    actor: Actor,
    comment_id: str,
    content: str,
    attachment_ids: Sequence[str] | None = None,
) -> Comment:
    """`attachment_ids` replaces the files of the comment; None keeps them."""
    comment = get_comment(session, actor, comment_id)
    before = _snapshot(comment)
    if attachment_ids is not None:
        comment.attachments = attachments.take(session, actor, attachment_ids, comment.id)
    comment.content = _clean(content, may_be_empty=bool(comment.attachments))
    session.flush()
    old, new = activity.diff(before, _snapshot(comment))
    if new:
        comment.updated_at = actor.at or utcnow()  # also when only the files changed
        session.flush()
        activity.record(actor, comment, "updated", before=old, after=new)
    return comment


def delete_comment(session: Session, actor: Actor, comment_id: str) -> None:
    comment = get_comment(session, actor, comment_id)
    activity.record(actor, comment, "deleted", before=_snapshot(comment))
    comment.deleted_at = utcnow()
    flag_modified(comment, "updated_at")  # not an edit: keeps the date
    session.flush()


def restore_comment(session: Session, actor: Actor, comment_id: str) -> Comment:
    comment = get_comment(session, actor, comment_id, deleted=True)
    comment.deleted_at = None
    flag_modified(comment, "updated_at")
    session.flush()
    activity.record(actor, comment, "restored", after=_snapshot(comment))
    return comment


def purge_deleted(session: Session, now: datetime | None = None) -> int:
    """Deletes for good the comments deleted more than 30 days ago (run by the worker)."""
    limit = (now or utcnow()) - tasks.TRASH
    old = list(
        session.scalars(
            select(Comment).where(Comment.deleted_at.is_not(None), Comment.deleted_at < limit)
        )
    )
    for comment in old:
        session.delete(comment)
    session.flush()
    return len(old)
