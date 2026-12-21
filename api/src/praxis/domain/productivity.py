"""Completed tasks counted by day, week and project (SUI-04), from the activity log.

The log rather than the tasks: a recurring task is completed again and again without
staying completed, and a deleted task was still done.
"""

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.models import PRIORITY_DEFAULT, ActivityEvent, Project, Task


@dataclass(frozen=True, slots=True)
class Completion:
    task_id: str
    at: datetime
    # In the user's zone.
    day: date
    priority: int
    # None when neither the task nor its deletion is known any more.
    project_id: str | None


def completions(
    session: Session, actor: Actor, *, since: datetime | None = None
) -> list[Completion]:
    """Every completion that was not undone, oldest first.

    Reopening a task takes its last completion back; so does giving a recurring task the
    date it had before it was completed, which is what Undo does.
    """
    query = select(
        ActivityEvent.object_id,
        ActivityEvent.action,
        ActivityEvent.occurred_at,
        ActivityEvent.before,
        ActivityEvent.after,
    ).where(
        ActivityEvent.owner_id == actor.user_id,
        ActivityEvent.object_type == "task",
        ActivityEvent.action.in_(("completed", "reopened", "updated", "deleted")),
    )
    if since is not None:
        query = query.where(ActivityEvent.occurred_at >= since)
    # Of each task, when it was completed and the date it had then if it is recurring.
    done: dict[str, list[tuple[datetime, str | None]]] = {}
    deleted: dict[str, dict[str, Any]] = {}
    for task_id, action, at, before, after in session.execute(
        query.order_by(ActivityEvent.occurred_at, ActivityEvent.id)
    ):
        past = done.setdefault(task_id, []) if action == "completed" else done.get(task_id)
        if action == "completed":
            done[task_id].append((at, (before or {}).get("due_date")))
        elif action == "deleted":
            deleted[task_id] = before or {}
        elif past:
            put_back = action == "updated" and (after or {}).get("due_date")
            reset = (after or {}).get("reset_by") is not None
            if (action == "reopened" and not reset) or (put_back and put_back == past[-1][1]):
                past.pop()

    zone = views.user_zone(session, actor)
    known = {
        task_id: (priority, project_id)
        for task_id, priority, project_id in session.execute(
            select(Task.id, Task.priority, Task.project_id).where(Task.owner_id == actor.user_id)
        )
    }
    found = []
    for task_id, moments in done.items():
        gone = deleted.get(task_id, {})
        priority, project_id = known.get(
            task_id, (gone.get("priority", PRIORITY_DEFAULT), gone.get("project_id"))
        )
        found += [
            Completion(task_id, at, at.astimezone(zone).date(), priority, project_id)
            for at, _ in moments
        ]
    return sorted(found, key=lambda c: c.at)


@dataclass(frozen=True, slots=True)
class ProjectCount:
    # None for the tasks whose project no longer exists.
    project_id: str | None
    name: str
    count: int


@dataclass(frozen=True, slots=True)
class Productivity:
    today: date
    # Every day up to today, and every week by its Monday, zeros included.
    days: dict[date, int]
    weeks: dict[date, int]
    # Most completed first.
    projects: list[ProjectCount]


def monday(day: date) -> date:
    return day - timedelta(days=day.weekday())


def productivity(session: Session, actor: Actor, weeks: int = 4) -> Productivity:
    """Tasks completed over the last `weeks` weeks, this one included."""
    today = views.today(session, actor)
    first = monday(today) - timedelta(weeks=weeks - 1)
    since = datetime.combine(first, time.min, views.user_zone(session, actor))
    found = completions(session, actor, since=since)
    by_day = Counter(c.day for c in found)
    by_project = Counter(c.project_id for c in found)
    names = {
        key: "Inbox" if is_inbox else name
        for key, name, is_inbox in session.execute(
            select(Project.id, Project.name, Project.is_inbox).where(
                Project.owner_id == actor.user_id
            )
        )
    }
    days = {first + timedelta(days=n): 0 for n in range((today - first).days + 1)}
    days |= {day: count for day, count in by_day.items() if day in days}
    totals = {first + timedelta(weeks=n): 0 for n in range(weeks)}
    for day, count in days.items():
        totals[monday(day)] += count
    projects: Counter[str | None] = Counter()
    for key, count in by_project.items():
        projects[key if key in names else None] += count
    return Productivity(
        today=today,
        days=days,
        weeks=totals,
        projects=[
            ProjectCount(key, names[key] if key else "Deleted projects", count)
            for key, count in sorted(
                projects.items(), key=lambda item: (-item[1], names.get(item[0] or "", ""))
            )
        ],
    )
