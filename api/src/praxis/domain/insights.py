"""Insights of a project (SUI-05): progress, tasks at risk, this week and the last one."""

from dataclasses import dataclass
from datetime import datetime, time, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.domain import projects, views
from praxis.domain.actor import Actor
from praxis.domain.productivity import completions, monday
from praxis.models import Task

# A deadline today, tomorrow or the day after is within 48 hours.
DEADLINE_DAYS = 2


@dataclass(frozen=True, slots=True)
class Insights:
    # Tasks and sub-tasks of the project, without those in the trash.
    completed: int
    total: int
    # Open tasks overdue or with a deadline past or within 48 hours, smart-sorted.
    at_risk: list[Task]
    # Completions, those of recurring tasks included.
    this_week: int
    last_week: int

    @property
    def percent(self) -> int:
        """Rounded down: 100 only when everything is completed."""
        return self.completed * 100 // self.total if self.total else 0


def project_insights(session: Session, actor: Actor, project_id: str) -> Insights:
    projects.get_project(session, actor, project_id)
    zone = views.user_zone(session, actor)
    today = views.today(session, actor)
    mine = select(Task).where(
        Task.owner_id == actor.user_id, Task.project_id == project_id, Task.deleted_at.is_(None)
    )
    tasks = list(session.scalars(mine))
    open_tasks = [task for task in tasks if not task.is_completed]
    soon = today + timedelta(days=DEADLINE_DAYS)

    def at_risk(task: Task) -> bool:
        due, _ = views.local_due(task, zone)
        late = due is not None and due < today
        return late or (task.deadline_date is not None and task.deadline_date <= soon)

    this_week = monday(today)
    last_week = this_week - timedelta(weeks=1)
    done_days = [
        c.day
        for c in completions(session, actor, since=datetime.combine(last_week, time.min, zone))
        if c.project_id == project_id
    ]
    return Insights(
        completed=len(tasks) - len(open_tasks),
        total=len(tasks),
        at_risk=sorted(filter(at_risk, open_tasks), key=lambda task: views.smart_key(task, zone)),
        this_week=sum(day >= this_week for day in done_days),
        last_week=sum(day < this_week for day in done_days),
    )
