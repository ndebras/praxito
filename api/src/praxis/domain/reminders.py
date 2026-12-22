"""Reminders (PLA-06): when they go off, and which ones are due.

A reminder goes off at `remind_at`, or `minutes_before` the task's date and time (a
floating time is read in the user's zone). It goes off once for a given moment; a
reminder before a recurring task goes off again at the next occurrence. A reminder
whose moment passed more than LATE ago while the worker was stopped is skipped, not
sent hours late.

Automatic reminders are not rows: every task with a time has one, `auto_reminder_minutes`
before (user settings), unless the task turns it off. `Task.auto_sent_for` is their memory.

A reminder put off belongs to the occurrence of the recurring task it was put off for
(`Reminder.occurrence`): once that one is done, it neither shows nor goes off.

None goes off during a vacation, nor once it is over.
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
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


def is_over(reminder: Reminder, task: Task) -> bool:
    """Whether it was put off for an occurrence done since."""
    if reminder.occurrence is None or task.due_date is None:
        return False
    return task.due_date > reminder.occurrence


def list_reminders(session: Session, actor: Actor, task_id: str) -> list[Reminder]:
    task = tasks.get_task(session, actor, task_id)
    query = select(Reminder).where(Reminder.owner_id == actor.user_id, Reminder.task_id == task.id)
    found = session.scalars(query.order_by(Reminder.created_at, Reminder.id))
    return [reminder for reminder in found if not is_over(reminder, task)]


def _check(task: Task, remind_at: datetime | None, minutes_before: int | None) -> None:
    if (remind_at is None) == (minutes_before is None):
        raise InvalidError(
            "give either a moment or a number of minutes before the task",
            field="remind_at",
            expected="remind_at or minutes_before",
        )
    if remind_at is not None:
        _check_future(remind_at, "remind_at")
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


def _check_future(moment: datetime, field: str) -> None:
    if moment.tzinfo is None:
        raise InvalidError(
            "the moment needs a time zone", field=field, expected="an ISO time with offset"
        )
    if moment <= utcnow():
        raise InvalidError("this moment is past", field=field, expected="a future time")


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
    _check(task, remind_at, minutes_before)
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


def get_reminder(session: Session, actor: Actor, reminder_id: str) -> Reminder:
    reminder = session.get(Reminder, reminder_id)
    if reminder is None or reminder.owner_id != actor.user_id:
        raise NotFoundError(f"reminder {reminder_id} not found", field="reminder_id")
    return reminder


def change_reminder(
    session: Session,
    actor: Actor,
    reminder_id: str,
    *,
    remind_at: datetime | None = None,
    minutes_before: int | None = None,
) -> Reminder:
    """Gives a reminder another moment, of either kind."""
    reminder = get_reminder(session, actor, reminder_id)
    task = tasks.get_task(session, actor, reminder.task_id)
    _check(task, remind_at, minutes_before)
    reminder.remind_at = remind_at
    reminder.minutes_before = minutes_before
    if reminder.occurrence is not None:
        reminder.occurrence = None if remind_at is None else _occurrence(task)
    session.flush()
    return reminder


def postpone(
    session: Session,
    actor: Actor,
    task_id: str,
    until: datetime,
    *,
    reminder_id: str | None = None,
    gone_off: bool = False,
) -> Reminder:
    """Puts a reminder of the task off until a moment; without `reminder_id`, the automatic
    one. A reminder at a moment moves. One before the task's time keeps its rule for the next
    occurrences: it is skipped this time, and a reminder at the new moment is added.

    `gone_off` says that it is the notification just received which is put off: nothing is
    skipped then, as a recurring task may have moved to its next date since."""
    task = tasks.get_task(session, actor, task_id)
    if task.is_completed:
        raise InvalidError("the task is completed", field="task_id", expected="an open task")
    _check_future(until, "until")
    if reminder_id is not None:
        reminder = get_reminder(session, actor, reminder_id)
        if reminder.task_id != task.id:
            raise NotFoundError(f"reminder {reminder_id} not found", field="reminder_id")
        if reminder.remind_at is not None:
            # One still to come may be meant for a later occurrence: it only moves.
            if gone_off or reminder.occurrence or reminder.remind_at <= utcnow():
                reminder.occurrence = _occurrence(task)
            reminder.remind_at = until
            session.flush()
            return reminder
    else:
        reminder = None
    new = add_reminder(session, actor, task.id, remind_at=until)
    new.occurrence = _occurrence(task)
    moment = None if gone_off else _moment(session, actor, task, reminder)
    if moment is not None:
        mark_sent(Due(reminder, task, moment))
    session.flush()
    return new


def _occurrence(task: Task) -> date | None:
    return task.due_date if task.recurrence_rule is not None else None


def _moment(
    session: Session, actor: Actor, task: Task, reminder: Reminder | None
) -> datetime | None:
    """When a reminder goes off, the automatic one without `reminder`."""
    zone = views.user_zone(session, actor)
    if reminder is not None:
        moment = fire_moment(reminder, task, zone)
    else:
        minutes, moment = automatic_minutes(session, task), task_moment(task, zone)
        moment = moment - timedelta(minutes=minutes) if moment and minutes is not None else None
    return moment.astimezone(UTC) if moment else None


def one_to_postpone(session: Session, actor: Actor, task: Task) -> "Due | None":
    """The reminder meant by "postpone the reminder": the last one that went off in the past
    day, else the next one to go off, else the last one."""
    now = utcnow()
    past, coming = [], []
    for reminder in [*list_reminders(session, actor, task.id), None]:
        moment = _moment(session, actor, task, reminder)
        if moment is None:
            continue
        if moment <= now:
            past.append(Due(reminder, task, moment))
        elif moment != (reminder.sent_for if reminder else task.auto_sent_for):
            coming.append(Due(reminder, task, moment))
    last = max(past, key=lambda due: due.moment, default=None)
    if last is not None and (not coming or now - last.moment <= timedelta(days=1)):
        return last
    return min(coming, key=lambda due: due.moment, default=None)


def delete_reminder(session: Session, actor: Actor, reminder_id: str) -> None:
    session.delete(get_reminder(session, actor, reminder_id))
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
        if is_over(reminder, task):
            continue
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
