from datetime import date
from datetime import time as time_of_day

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from praxis import filters as language
from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskOut
from praxis.domain import calendar, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.models import Task

router = APIRouter(tags=["views"])


class TodayOut(BaseModel):
    day: date
    overdue: list[TaskOut]
    today: list[TaskOut]
    completed: list[TaskOut] = Field(description="Completed today, with include_completed")


class UpcomingDay(BaseModel):
    day: date
    tasks: list[TaskOut]


class UpcomingOut(BaseModel):
    start: date
    overdue: list[TaskOut] = Field(description="Before today, when the range starts today")
    days: list[UpcomingDay] = Field(description="Every day of the range, empty ones included")


class CalendarEntry(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    task_id: str
    day: date = Field(description="In the user's zone")
    time: time_of_day | None = Field(description="In the user's zone; null for the whole day")
    projected: bool = Field(description="A later date of a recurring task, not its due date")
    deadline: bool = Field(
        description="The deadline of the task, on a day it does not show already"
    )


class CalendarOut(BaseModel):
    start: date
    end: date = Field(description="Last day, included")
    tasks: list[TaskOut] = Field(description="The tasks of the entries, once each")
    entries: list[CalendarEntry] = Field(
        description="Deadlines, then the rest by day and time, whole days first"
    )


@router.get("/views/inbox")
def inbox(actor: CurrentActor, db: Db, include_completed: bool = False) -> list[TaskOut]:
    """Open tasks of the Inbox, in manual order; completed ones too on request."""
    return TaskOut.many(db, views.inbox_tasks(db, actor, include_completed=include_completed))


@router.get("/views/today")
def today(
    actor: CurrentActor, db: Db, day: date | None = None, include_completed: bool = False
) -> TodayOut:
    """Overdue tasks, then the day's tasks (today in the user's zone by default).

    Each list ends with the open sub-tasks without a date of its tasks, to show under them.
    """
    day = day or views.today(db, actor)
    zone = views.user_zone(db, actor)
    found = views.today_tasks(db, actor, day)
    overdue = [t for t in found if (views.local_due(t, zone)[0] or day) < day]
    return TodayOut(
        day=day,
        overdue=TaskOut.many(db, views.with_undated_subtasks(db, actor, overdue)),
        today=TaskOut.many(
            db, views.with_undated_subtasks(db, actor, [t for t in found if t not in overdue])
        ),
        completed=TaskOut.many(db, views.completed_on(db, actor, day)) if include_completed else [],
    )


@router.get("/views/upcoming")
def upcoming(
    actor: CurrentActor,
    db: Db,
    start: date | None = None,
    days: int = Query(14, ge=1, le=92),
) -> UpcomingOut:
    """Open tasks day by day from `start` (today by default), smart-sorted (VUE-01).

    When the range starts today or before, overdue tasks come first, as in Today.
    """
    today = views.today(db, actor)
    start = start or today
    zone = views.user_zone(db, actor)
    by_day: dict[date, list[Task]] = {
        date.fromordinal(start.toordinal() + n): [] for n in range(days)
    }
    for task in views.upcoming_tasks(db, actor, start, days):
        by_day[views.local_due(task, zone)[0] or start].append(task)
    overdue = []
    if start <= today:
        overdue = [
            t
            for t in views.today_tasks(db, actor, today)
            if (views.local_due(t, zone)[0] or start) < start
        ]
    return UpcomingOut(
        start=start,
        overdue=TaskOut.many(db, views.with_undated_subtasks(db, actor, overdue)),
        days=[
            UpcomingDay(
                day=day, tasks=TaskOut.many(db, views.with_undated_subtasks(db, actor, found))
            )
            for day, found in by_day.items()
        ],
    )


def _source(
    db: Session, actor: Actor, project_id: str | None, query: str | None, completed: bool = False
) -> list[Task] | None:
    """The tasks of a project or found by a filter query; None without either."""
    if project_id is not None and query is not None:
        raise InvalidError(
            "give project_id or query, not both", field="query", expected="one of the two"
        )
    if query is not None:
        # A task found by several parts of the query shows once.
        parts = language.run(db, actor, query)
        return list({task.id: task for part in parts for task in part.tasks}.values())
    if project_id is not None:
        return views.project_tasks(db, actor, project_id, include_completed=completed)
    return None


@router.get("/views/unscheduled")
def unscheduled(
    actor: CurrentActor,
    db: Db,
    project_id: str | None = None,
    query: str | None = Query(None, min_length=1, max_length=1000, description="A filter query"),
) -> list[TaskOut]:
    """Open tasks without a time, to plan on a calendar (VUE-04): dated ones first."""
    found = calendar.unscheduled_tasks(db, actor, _source(db, actor, project_id, query))
    return TaskOut.many(db, found)


@router.get("/views/calendar")
def calendar_view(
    actor: CurrentActor,
    db: Db,
    start: date,
    days: int = Query(7, ge=1, le=92),
    project_id: str | None = None,
    query: str | None = Query(None, min_length=1, max_length=1000, description="A filter query"),
    include_completed: bool = False,
) -> CalendarOut:
    """Tasks placed on their day from `start`, in the user's zone (VUE-02).

    Open tasks of every project, of one project, or found by a filter query. A recurring
    task also gives its next dates, marked `projected`; an open task its deadline, marked
    `deadline`. Completed tasks come on request,
    except with a query, which chooses by itself.
    """
    found = _source(db, actor, project_id, query, include_completed)
    if found is None:
        found = calendar.dated_tasks(db, actor, include_completed=include_completed, deadlines=True)
    last = date.fromordinal(start.toordinal() + days - 1)
    placed = calendar.place(db, actor, found, start, last)
    entries = calendar.deadline_entries(placed, found, start, last) + placed
    shown = {entry.task_id for entry in entries}
    return CalendarOut(
        start=start,
        end=last,
        tasks=TaskOut.many(db, [task for task in found if task.id in shown]),
        entries=[CalendarEntry.model_validate(entry) for entry in entries],
    )


@router.post("/views/today/reschedule-overdue")
def reschedule_overdue(actor: CurrentActor, db: Db) -> list[TaskOut]:
    """Moves every overdue task to today, keeping its time and its recurrence (PLA-05)."""
    moved = tasks.reschedule_overdue(db, actor)
    db.commit()
    return TaskOut.many(db, moved)


@router.get("/views/deadlines")
def deadlines(actor: CurrentActor, db: Db, within_days: int = 7) -> list[TaskOut]:
    """Open tasks whose deadline is past or within the next days, soonest first (PLA-03)."""
    return TaskOut.many(db, views.deadline_tasks(db, actor, within_days=within_days))


@router.get("/views/trash")
def trash(actor: CurrentActor, db: Db) -> list[TaskOut]:
    """Deleted tasks, latest first; sub-tasks deleted with their parent come back with it."""
    return [TaskOut.of(task) for task in tasks.trashed_tasks(db, actor)]


@router.get("/projects/{project_id}/tasks")
def project_tasks(
    project_id: str, actor: CurrentActor, db: Db, include_completed: bool = False
) -> list[TaskOut]:
    """Open tasks of a project, in manual order; completed ones too on request."""
    found = views.project_tasks(db, actor, project_id, include_completed=include_completed)
    return TaskOut.many(db, found)
