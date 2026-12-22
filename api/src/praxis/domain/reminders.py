"""Reminders (PLA-06): when they go off, and which ones are due.

A reminder goes off at `remind_at`, or `minutes_before` the task's date and time (a
floating time is read in the user's zone). It goes off once for a given moment; a
reminder before a recurring task goes off again at the next occurrence. A reminder
whose moment passed more than LATE ago while the worker was stopped is skipped, not
sent hours late.

Automatic reminders are not rows: every task with a time has one, `auto_reminder_minutes`
before (user settings), unless the task turns it off. `Task.auto_sent_for` is their memory.

None goes off during a vacation, nor once it is over.
"""

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from praxis.db import utcnow
from praxis.domain import tasks, vacation, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Reminder, Task, UserSettings

MAX_PER_TASK = 10
MAX_MINUTES_BEFORE = 7 * 24 * 60
LATE = timedelta(hours=1)


def task_moment(task: Task, zone: ZoneInfo) -> datetime | None:
    """The task's date and time as an instant, or None without a time."""
    if task.due_date is None or task.due_time is None:
        return None
    task_zone = ZoneInfo(task.due_timezone) if task.due_timezone else zone
    return datetime.combine(task.due_date, task.due_time, task_zone)


def fire_moment(reminder: Reminder, task: Task, zone: ZoneInfo) -> datetime | None:
    """When the reminder goes off; None when it cannot (no time on the task)."""
    if reminder.remind_at is not None:
        return reminder.remind_at
    moment = task_moment(task, zone)
    if moment is None or reminder.minutes_before is None:
        return None
    return moment - timedelta(minutes=reminder.minutes_before)


def list_reminders(session: Session, actor: Actor, task_id: str) -> list[Reminder]:
    task = tasks.get_task(session, actor, task_id)
    query = select(Reminder).where(Reminder.owner_id == actor.user_id, Reminder.task_id == task.id)
    return list(session.scalars(query.order_by(Reminder.created_at, Reminder.id)))


def add_reminder(
    session: Session,
    actor: Actor,
    task_id: str,
    *,
    remind_at: datetime | None = None,
    minutes_before: int | None = None,
) -> Reminder:
    """A reminder at `remind_at` (an instant), or `minutes_before` the task's time."""
    task = tasks.get_task(session, actor, task_id)
    if (remind_at is None) == (minutes_before is None):
        raise InvalidError(
            "give either a moment or a number of minutes before the task",
            field="remind_at",
            expected="remind_at or minutes_before",
        )
    if remind_at is not None:
        if remind_at.tzinfo is None:
            raise InvalidError(
                "the moment needs a time zone",
                field="remind_at",
                expected="an ISO time with offset",
            )
        if remind_at <= utcnow():
            raise InvalidError("this moment is past", field="remind_at", expected="a future time")
    if minutes_before is not None:
        if not 0 <= minutes_before <= MAX_MINUTES_BEFORE:
            raise InvalidError(
                "a reminder goes off at most 7 days before",
                field="minutes_before",
                expected=f"0 to {MAX_MINUTES_BEFORE}",
            )
        if task.due_time is None:
            raise InvalidError(
                "the task has no time: give it a time, or remind at a fixed moment",
                field="minutes_before",
                expected="a task with a date and time",
            )
    count = len(list_reminders(session, actor, task_id))
    if count >= MAX_PER_TASK:
        raise InvalidError(f"at most {MAX_PER_TASK} reminders per task", field="task_id")
    reminder = Reminder(
        owner_id=actor.user_id,
        task_id=task.id,
        remind_at=remind_at,
        minutes_before=minutes_before,
    )
    session.add(reminder)
    session.flush()
    return reminder


def delete_reminder(session: Session, actor: Actor, reminder_id: str) -> None:
    reminder = session.get(Reminder, reminder_id)
    if reminder is None or reminder.owner_id != actor.user_id:
        raise NotFoundError(f"reminder {reminder_id} not found", field="reminder_id")
    session.delete(reminder)
    session.flush()


@dataclass
class Due:
    reminder: Reminder | None  # None: the automatic one
    task: Task
    moment: datetime


def due_reminders(session: Session, now: datetime | None = None) -> list[Due]:
    """Reminders of open tasks whose moment has come and that have not gone off for
    it. Those more than LATE behind are marked as gone off without being returned."""
    now = now or utcnow()
    rows = session.execute(
        select(Reminder, Task, UserSettings.timezone)
        .join(Task, Task.id == Reminder.task_id)
        .join(UserSettings, UserSettings.user_id == Reminder.owner_id)
        .where(Task.is_completed.is_(False), Task.deleted_at.is_(None))
    )
    due: list[Due] = []
    chosen = set()  # moments the user asked for
    for reminder, task, timezone in rows:
        moment = fire_moment(reminder, task, ZoneInfo(timezone))
        if moment is not None:
            chosen.add((task.id, moment))
        if moment is None or moment > now or reminder.sent_for == moment:
            continue
        if moment < now - LATE:
            reminder.sent_for = moment  # missed while stopped: skip
            continue
        due.append(Due(reminder, task, moment))
    for item in _automatic(session, now):
        if (item.task.id, item.moment) in chosen:
            mark_sent(item)  # one notification is enough
        else:
            due.append(item)
    kept = [item for item in due if not _away(session, item)]
    session.flush()
    return kept


def _away(session: Session, due: Due) -> bool:
    """Whether the reminder comes during a vacation; then it is marked as gone off, not to
    go off on return."""
    actor = Actor(user_id=due.task.owner_id, origin="system")
    day = due.moment.astimezone(views.user_zone(session, actor)).date()
    if not vacation.away(session, actor).on(day):
        return False
    mark_sent(due)
    return True


def automatic_minutes(session: Session, task: Task) -> int | None:
    """Minutes between the automatic reminder of the task and its time; None without one."""
    if task.due_time is None or not task.auto_reminder:
        return None
    return session.get_one(UserSettings, task.owner_id).auto_reminder_minutes


def _automatic(session: Session, now: datetime) -> list[Due]:
    """The automatic reminders whose moment has come, at most LATE ago. A task changed
    after that moment (created or moved ten minutes before its time) gets none: the user
    has just seen it."""
    day = timedelta(days=1)
    rows = session.execute(
        select(Task, UserSettings.timezone, UserSettings.auto_reminder_minutes)
        .join(UserSettings, UserSettings.user_id == Task.owner_id)
        .where(
            Task.is_completed.is_(False),
            Task.deleted_at.is_(None),
            Task.auto_reminder.is_(True),
            Task.due_time.is_not(None),
            UserSettings.auto_reminder_minutes.is_not(None),
            # Wide enough for every time zone; the exact moment is checked below.
            Task.due_date >= (now - 2 * day).date(),
            Task.due_date <= (now + timedelta(minutes=MAX_MINUTES_BEFORE) + 2 * day).date(),
        )
    )
    due = []
    for task, timezone, minutes in rows:
        moment = task_moment(task, ZoneInfo(timezone))
        if moment is None or minutes is None:  # pragma: no cover - excluded by the query
            continue
        moment = (moment - timedelta(minutes=minutes)).astimezone(UTC)
        if now - LATE <= moment <= now and task.auto_sent_for != moment:
            if task.updated_at <= moment:
                due.append(Due(None, task, moment))
            else:
                mark_sent(Due(None, task, moment))
    return due


def mark_sent(due: Due) -> None:
    if due.reminder is not None:
        due.reminder.sent_for = due.moment
    else:
        due.task.auto_sent_for = due.moment
        flag_modified(due.task, "updated_at")  # not a change of the task: keeps the date
