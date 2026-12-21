"""Tasks placed on a calendar (VUE-02), with the next dates of recurring tasks."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis import recurrence
from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.models import Task

# A fixed time in another zone can fall on the day before or after once converted.
_MARGIN = timedelta(days=1)


@dataclass(frozen=True, slots=True)
class Entry:
    task_id: str
    day: date
    time: time | None
    projected: bool


def dated_tasks(session: Session, actor: Actor, *, include_completed: bool = False) -> list[Task]:
    """The user's tasks with a date, open ones unless asked otherwise."""
    query = select(Task).where(
        Task.owner_id == actor.user_id, Task.deleted_at.is_(None), Task.due_date.is_not(None)
    )
    if not include_completed:
        query = query.where(Task.is_completed.is_(False))
    return list(session.scalars(query))


def unscheduled_tasks(
    session: Session, actor: Actor, tasks: Sequence[Task] | None = None
) -> list[Task]:
    """Open tasks without a time, among `tasks` or all the user's, smart-sorted (VUE-04)."""
    if tasks is None:
        tasks = views.find_tasks(session, actor)
    zone = views.user_zone(session, actor)
    waiting = [task for task in tasks if task.due_time is None and not task.is_completed]
    return sorted(waiting, key=lambda task: views.smart_key(task, zone))


def place(
    session: Session, actor: Actor, tasks: Sequence[Task], first: date, last: date
) -> list[Entry]:
    """Where the tasks fall from `first` to `last` (included), in the user's zone.

    A recurring task shows on its due date, then on the dates it will move to if it is
    done on time (`projected`).
    """
    zone = views.user_zone(session, actor)
    today = views.today(session, actor)
    entries = []
    for task in tasks:
        if task.due_date is None:
            continue
        dates = [task.due_date]
        if task.recurrence_rule is not None and not task.is_completed:
            dates += recurrence.future_dates(
                task.recurrence_rule,
                start=task.recurrence_start or task.due_date,
                due=task.due_date,
                today=today,
                last=last + _MARGIN,
                from_completion=task.recurrence_from_completion,
                until=task.recurrence_until,
            )
        for index, date_ in enumerate(dates):
            day, at = views.local_moment(date_, task.due_time, task.due_timezone, zone)
            if first <= day <= last:
                entries.append(Entry(task.id, day, at, projected=index > 0))
    priority = {task.id: task.priority for task in tasks}
    return sorted(
        entries,
        key=lambda e: (e.day, e.time is not None, e.time or time.min, priority[e.task_id]),
    )
