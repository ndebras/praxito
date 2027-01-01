"""Task views (VUE-01) and the smart sort (VUE-05).

A fixed time is converted to the user's zone; a floating time is read as local.
"""

from datetime import date, datetime, time, timedelta
from typing import Protocol
from zoneinfo import ZoneInfo

from sqlalchemy import Select, case, func, select
from sqlalchemy.orm import Session

from praxis import search
from praxis.db import utcnow
from praxis.domain import projects
from praxis.domain.actor import Actor
from praxis.models import Label, Section, Task, UserSettings

_LATE = date.max


def user_zone(session: Session, actor: Actor) -> ZoneInfo:
    """The user's zone, read once per session: a batch of 50 tasks asks 50 times."""
    key = ("zone", actor.user_id)
    if key not in session.info:
        settings = session.scalars(
            select(UserSettings)
            .where(UserSettings.user_id == actor.user_id)
            .execution_options(autoflush=False)
        ).one()
        session.info[key] = ZoneInfo(settings.timezone)
    zone: ZoneInfo = session.info[key]
    return zone


def today(session: Session, actor: Actor) -> date:
    """The user's day; for a change made offline, the day it was made."""
    return (actor.at or utcnow()).astimezone(user_zone(session, actor)).date()


class Dated(Protocol):
    """What the smart sort reads: a Task, or a lighter row with the same fields."""

    id: str
    priority: int
    due_date: date | None
    due_time: time | None
    due_timezone: str | None
    deadline_date: date | None
    child_order: int
    created_at: datetime


def local_due(task: Dated, zone: ZoneInfo) -> tuple[date | None, time | None]:
    """The task's day and time in the user's zone."""
    if task.due_date is None:
        return None, task.due_time
    return local_moment(task.due_date, task.due_time, task.due_timezone, zone)


def local_moment(
    day: date, at: time | None, timezone: str | None, zone: ZoneInfo
) -> tuple[date, time | None]:
    """A day and time in the user's zone; without a zone of their own, they are already."""
    if at is None or timezone is None:
        return day, at
    local = datetime.combine(day, at, ZoneInfo(timezone)).astimezone(zone)
    return local.date(), local.time()


def smart_key(task: Dated, zone: ZoneInfo) -> tuple[object, ...]:
    """Date and time, then priority, deadline, manual order and creation (VUE-05)."""
    day, at = local_due(task, zone)
    return (
        day or _LATE,
        at is None,
        at or time.min,
        task.priority,
        task.deadline_date or _LATE,
        task.child_order,
        task.created_at,
        task.id,
    )


def _open_tasks(actor: Actor) -> Select[Task]:
    return select(Task).where(
        Task.owner_id == actor.user_id, Task.deleted_at.is_(None), Task.is_completed.is_(False)
    )


def inbox_tasks(session: Session, actor: Actor, *, include_completed: bool = False) -> list[Task]:
    inbox = projects.get_inbox(session, actor)
    return project_tasks(session, actor, inbox.id, include_completed=include_completed)


def inbox_count(session: Session, actor: Actor) -> int:
    """How many open tasks wait in the Inbox, without loading them."""
    inbox = projects.get_inbox(session, actor)
    query = select(func.count()).select_from(
        _open_tasks(actor).where(Task.project_id == inbox.id).subquery()
    )
    return int(session.scalar(query) or 0)


def project_tasks(
    session: Session, actor: Actor, project_id: str, *, include_completed: bool = False
) -> list[Task]:
    """Open tasks of a project, in manual order (sub-tasks after their parent's siblings).

    With `include_completed`, completed tasks come too (VUE-07).
    """
    projects.get_project(session, actor, project_id)
    archived = select(Section.id).where(Section.project_id == project_id, Section.is_archived)
    base = (
        select(Task).where(Task.owner_id == actor.user_id, Task.deleted_at.is_(None))
        if include_completed
        else _open_tasks(actor)
    )
    query = base.where(
        Task.project_id == project_id,
        Task.section_id.is_(None) | Task.section_id.not_in(archived),
    )
    return list(session.scalars(query.order_by(Task.child_order, Task.created_at, Task.id)))


def today_tasks(session: Session, actor: Actor, day: date | None = None) -> list[Task]:
    """Open tasks due on `day` (today by default) or overdue, smart-sorted.

    The query takes one extra day of margin: a fixed time in another zone can fall on
    the next or previous day once converted.
    """
    zone = user_zone(session, actor)
    day = day or today(session, actor)
    margin = date.fromordinal(day.toordinal() + 1)
    candidates = session.scalars(
        _open_tasks(actor).where(Task.due_date.is_not(None), Task.due_date <= margin)
    )
    due = []
    for task in candidates:
        local_day, _ = local_due(task, zone)
        if local_day is not None and local_day <= day:
            due.append(task)
    return sorted(due, key=lambda task: smart_key(task, zone))


def find_tasks(
    session: Session,
    actor: Actor,
    *,
    text: str | None = None,
    project_id: str | None = None,
    label: str | None = None,
    priority: int | None = None,
    due_from: date | None = None,
    due_until: date | None = None,
    has_date: bool | None = None,
    parent_id: str | None = None,
    section_id: str | None = None,
) -> list[Task]:
    """Open tasks matching every given criterion, smart-sorted.

    `text` matches the title or description: every word, as a prefix, without case or
    accents (full-text index). Date bounds are inclusive
    and read in the user's zone; tasks without a date are left out when a bound is set.
    """
    zone = user_zone(session, actor)
    query = _open_tasks(actor)
    if text:
        query = query.where(search.matches(session, text))
    if project_id is not None:
        projects.get_project(session, actor, project_id)
        query = query.where(Task.project_id == project_id)
    if parent_id is not None:
        query = query.where(Task.parent_id == parent_id)
    if section_id is not None:
        query = query.where(Task.section_id == section_id)
    if priority is not None:
        query = query.where(Task.priority == priority)
    if label is not None:
        query = query.where(Task.labels.any(func.lower(Label.name) == label.strip().lower()))
    if has_date is not None:
        query = query.where(Task.due_date.is_not(None) if has_date else Task.due_date.is_(None))
    if due_from is not None or due_until is not None:
        # In SQL, a day of margin: a fixed time can fall on another day in the user's zone.
        if due_from is not None:
            query = query.where(Task.due_date >= due_from - timedelta(days=1))
        if due_until is not None:
            query = query.where(Task.due_date <= due_until + timedelta(days=1))
    found = list(session.scalars(query))
    if due_from is not None or due_until is not None:
        low, high = due_from or date.min, due_until or date.max
        found = [t for t in found if (day := local_due(t, zone)[0]) and low <= day <= high]
    return sorted(found, key=lambda task: smart_key(task, zone))


def completed_tasks(
    session: Session,
    actor: Actor,
    *,
    since: datetime | None = None,
    until: datetime | None = None,
    project_id: str | None = None,
) -> list[Task]:
    """Completed tasks (not deleted), most recently completed first."""
    query = select(Task).where(
        Task.owner_id == actor.user_id, Task.deleted_at.is_(None), Task.is_completed.is_(True)
    )
    if project_id is not None:
        projects.get_project(session, actor, project_id)
        query = query.where(Task.project_id == project_id)
    if since is not None:
        query = query.where(Task.completed_at >= since)
    if until is not None:
        query = query.where(Task.completed_at < until)
    return list(session.scalars(query.order_by(Task.completed_at.desc(), Task.id)))


def subtasks(session: Session, actor: Actor, task_id: str) -> list[Task]:
    """Direct sub-tasks of a task, open or completed, in manual order."""
    query = select(Task).where(
        Task.owner_id == actor.user_id, Task.parent_id == task_id, Task.deleted_at.is_(None)
    )
    return list(session.scalars(query.order_by(Task.child_order, Task.created_at, Task.id)))


def subtask_counts(session: Session, task_ids: list[str]) -> dict[str, tuple[int, int]]:
    """Completed and total direct sub-tasks (not deleted) of the tasks that have some."""
    if not task_ids:
        return {}
    rows = session.execute(
        select(Task.parent_id, func.count(), func.sum(case((Task.is_completed, 1), else_=0)))
        .where(Task.parent_id.in_(task_ids), Task.deleted_at.is_(None))
        .group_by(Task.parent_id)
    )
    return {parent: (int(done or 0), int(total)) for parent, total, done in rows if parent}


def with_undated_subtasks(session: Session, actor: Actor, found: list[Task]) -> list[Task]:
    """The tasks, then the open sub-tasks without a date of any of them, at any depth,
    in manual order: date views show them under their parent. Dated sub-tasks are left
    out, as they show on their own day."""
    result = list(found)
    seen = {task.id for task in found}
    parents = list(seen)
    while parents:
        children = session.scalars(
            _open_tasks(actor)
            .where(Task.parent_id.in_(parents), Task.due_date.is_(None))
            .order_by(Task.child_order, Task.created_at)
        ).all()
        children = [child for child in children if child.id not in seen]
        seen.update(child.id for child in children)
        result.extend(children)
        parents = [child.id for child in children]
    return result


def parent_contents(session: Session, parent_ids: list[str]) -> dict[str, str]:
    """Titles of the given parent tasks, by id (owner already checked on the children)."""
    if not parent_ids:
        return {}
    rows = session.execute(select(Task.id, Task.content).where(Task.id.in_(set(parent_ids))))
    return {task_id: content for task_id, content in rows}


def deadline_tasks(session: Session, actor: Actor, *, within_days: int = 7) -> list[Task]:
    """Open tasks whose deadline is past or within `within_days` days, soonest first."""
    limit = date.fromordinal(today(session, actor).toordinal() + within_days)
    query = _open_tasks(actor).where(Task.deadline_date.is_not(None), Task.deadline_date <= limit)
    return list(session.scalars(query.order_by(Task.deadline_date, Task.priority, Task.id)))


def completed_on(session: Session, actor: Actor, day: date) -> list[Task]:
    """Tasks completed on `day` in the user's zone, latest first."""
    zone = user_zone(session, actor)
    start = datetime.combine(day, time.min, zone)
    end = datetime.combine(date.fromordinal(day.toordinal() + 1), time.min, zone)
    return completed_tasks(session, actor, since=start, until=end)


def upcoming_tasks(session: Session, actor: Actor, start: date, days: int) -> list[Task]:
    """Open tasks due from `start` for `days` days (in the user's zone), smart-sorted."""
    end = date.fromordinal(start.toordinal() + days - 1)
    return find_tasks(session, actor, due_from=start, due_until=end)
