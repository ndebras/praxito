"""Karma (SUI-03): points, levels, goals and streaks.

Nothing is stored but the goals: everything else is worked out from the activity log, so
tasks completed before Karma existed count, and undoing a completion takes its points back.

The scale, chosen by the owner: a completed task gives 4 points in P1, 3 in P2, 2 in P3 and
1 in P4; a task more than 4 days late costs one point, once per date it was given; reaching
the goal of a day or of a week gives a bonus. During a vacation, late tasks cost nothing and the
streaks are paused.
"""

from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis.domain import vacation as vacations
from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.domain.productivity import completions, monday
from praxis.models import ActivityEvent, Goals, Task

POINTS = {1: 4, 2: 3, 3: 2, 4: 1}
# The day a task becomes "more than 4 days late".
LATE_AFTER = timedelta(days=5)
DAILY_BONUS = 5
WEEKLY_BONUS = 10

LEVELS = (
    (0, "Beginner"),
    (100, "Novice"),
    (500, "Intermediate"),
    (1000, "Advanced"),
    (2500, "Professional"),
    (5000, "Expert"),
    (10000, "Master"),
    (20000, "Enlightened"),
)

# As in Todoist: 5 tasks a day, 25 a week, the weekend off. Days are ISO: 1 is Monday.
DEFAULT_DAILY = 5
DEFAULT_WEEKLY = 25
DEFAULT_DAYS_OFF = (6, 7)
MAX_GOAL = 1000


@dataclass(frozen=True, slots=True)
class Goal:
    # 0: no goal.
    daily: int = DEFAULT_DAILY
    weekly: int = DEFAULT_WEEKLY
    days_off: tuple[int, ...] = DEFAULT_DAYS_OFF


@dataclass(slots=True)
class DayPoints:
    """What a day brought; the bonus of a week is on the day that reached its goal."""

    count: int = 0
    completed: int = 0
    bonus: int = 0
    late: int = 0

    @property
    def total(self) -> int:
        return self.completed + self.bonus - self.late


@dataclass(frozen=True, slots=True)
class Streak:
    current: int
    best: int


@dataclass(frozen=True, slots=True)
class Karma:
    today: date
    goal: Goal
    points: int
    days: dict[date, DayPoints]
    daily_streak: Streak
    weekly_streak: Streak
    week_count: int

    @property
    def level(self) -> int:
        """The index of the level reached in LEVELS."""
        return max(i for i, (needed, _) in enumerate(LEVELS) if self.points >= needed)


@dataclass(frozen=True, slots=True)
class GoalHistory:
    """The goals of each period: changing them does not rewrite the past."""

    periods: Sequence[tuple[date, Goal]] = field(default_factory=tuple)

    def on(self, day: date) -> Goal:
        """The first goals set also count for the time before them."""
        if not self.periods:
            return Goal()
        past = [goal for since, goal in self.periods if since <= day]
        return past[-1] if past else self.periods[0][1]


def goal_history(session: Session, actor: Actor) -> GoalHistory:
    rows = session.scalars(
        select(Goals).where(Goals.owner_id == actor.user_id).order_by(Goals.since)
    )
    return GoalHistory(
        [(row.since, Goal(row.daily, row.weekly, tuple(row.days_off))) for row in rows]
    )


def set_goals(session: Session, actor: Actor, goal: Goal) -> None:
    """Sets the goals from today on."""
    for name, value in (("daily", goal.daily), ("weekly", goal.weekly)):
        if not 0 <= value <= MAX_GOAL:
            raise InvalidError(
                f"a goal is 0 to {MAX_GOAL} tasks", field=name, expected=f"0 to {MAX_GOAL}"
            )
    if not set(goal.days_off) <= set(range(1, 8)):
        raise InvalidError(
            "a day off is 1 (Monday) to 7 (Sunday)", field="days_off", expected="1 to 7"
        )
    session.merge(
        Goals(
            owner_id=actor.user_id,
            since=views.today(session, actor),
            daily=goal.daily,
            weekly=goal.weekly,
            days_off=sorted(set(goal.days_off)),
        )
    )
    session.flush()


def late_days(session: Session, actor: Actor, today: date, zone: ZoneInfo) -> list[date]:
    """The days when an open task became more than 4 days late, once per date it had."""
    events = session.execute(
        select(
            ActivityEvent.object_id,
            ActivityEvent.action,
            ActivityEvent.occurred_at,
            ActivityEvent.after,
        )
        .where(ActivityEvent.owner_id == actor.user_id, ActivityEvent.object_type == "task")
        .order_by(ActivityEvent.occurred_at, ActivityEvent.id)
    )
    found: list[date] = []
    # Of each open task with a date: that date, and the day it was given.
    waiting: dict[str, tuple[date, date]] = {}
    dates: dict[str, date | None] = {}

    def close(task_id: str, day: date) -> None:
        """What the task had until `day`: late by then, or not."""
        if task_id in waiting:
            due, given = waiting.pop(task_id)
            if given <= due + LATE_AFTER < day:
                found.append(due + LATE_AFTER)

    for task_id, action, at, after in events:
        day = _local_day(at, zone)
        state: dict[str, Any] = after or {}
        if action in ("deleted", "purged") or (action == "completed" and "due_date" not in state):
            close(task_id, day)
            continue
        if "due_date" in state:
            value = state["due_date"]
            due = date.fromisoformat(value) if value else None
        elif action == "reopened":
            due = dates.get(task_id)
        else:
            continue
        dates[task_id] = due
        if task_id in waiting and waiting[task_id][0] == due:
            continue
        close(task_id, day)
        if due is not None and not state.get("is_completed"):
            waiting[task_id] = (due, day)

    # The log does not tell the tasks that went away with their project.
    still_open = set(
        session.scalars(
            select(Task.id).where(
                Task.owner_id == actor.user_id,
                Task.is_completed.is_(False),
                Task.deleted_at.is_(None),
            )
        )
    )
    for task_id in still_open & waiting.keys():
        close(task_id, today + timedelta(days=1))
    return found


def _local_day(at: datetime, zone: ZoneInfo) -> date:
    return at.astimezone(zone).date()


def _streak(reached: Sequence[bool | None]) -> Streak:
    """Of days or weeks in order; None neither extends nor breaks it. The last one is in
    progress: not reached yet, it does not break it either."""
    current = best = 0
    for index, ok in enumerate(reached):
        if ok:
            current += 1
            best = max(best, current)
        elif ok is False and index < len(reached) - 1:
            current = 0
    return Streak(current, best)


# By user: what the figures depend on, and the figures. Reading the whole log takes a
# while, and the pages ask for it at every visit.
_cache: dict[str, tuple[object, Karma]] = {}


def karma(session: Session, actor: Actor) -> Karma:
    today = views.today(session, actor)
    zone = views.user_zone(session, actor)
    goals = goal_history(session, actor)
    count, last_event = session.execute(
        select(func.count(), func.max(ActivityEvent.id)).where(
            ActivityEvent.owner_id == actor.user_id
        )
    ).one()
    away = vacations.away(session, actor)
    key = (count, last_event, today, zone.key, goals, away)
    known = _cache.get(actor.user_id)
    if known is None or known[0] != key:
        known = (key, _work_out(session, actor, today, zone, goals, away))
        _cache[actor.user_id] = known
    return known[1]


def _work_out(
    session: Session,
    actor: Actor,
    today: date,
    zone: ZoneInfo,
    goals: GoalHistory,
    away: vacations.Away,
) -> Karma:
    done = [c for c in completions(session, actor) if c.day <= today]
    late = Counter(day for day in late_days(session, actor, today, zone) if not away.on(day))
    first = min([today, *(c.day for c in done), *late])
    days = {first + timedelta(days=n): DayPoints() for n in range((today - first).days + 1)}
    for day, count in late.items():
        days[day].late = count
    weeks: Counter[date] = Counter()
    for completion in done:
        entry = days[completion.day]
        entry.count += 1
        entry.completed += POINTS[completion.priority]
        week = monday(completion.day)
        weeks[week] += 1
        goal = goals.on(completion.day)
        if goal.daily and entry.count == goal.daily:
            entry.bonus += DAILY_BONUS
        if goal.weekly and weeks[week] == goals.on(week).weekly:
            entry.bonus += WEEKLY_BONUS

    def day_reached(day: date) -> bool | None:
        goal = goals.on(day)
        if goal.daily and days[day].count >= goal.daily:
            return True
        off = day.isoweekday() in goal.days_off or away.on(day)
        return None if not goal.daily or off else False

    def week_reached(week: date) -> bool | None:
        needed = goals.on(week).weekly
        if needed and weeks[week] >= needed:
            return True
        return None if not needed or away.during(week, week + timedelta(days=6)) else False

    all_weeks = [
        monday(first) + timedelta(weeks=n)
        for n in range((monday(today) - monday(first)).days // 7 + 1)
    ]
    return Karma(
        today=today,
        goal=goals.on(today),
        points=max(0, sum(day.total for day in days.values())),
        days=days,
        daily_streak=_streak([day_reached(day) for day in days]),
        weekly_streak=_streak([week_reached(week) for week in all_weeks]),
        week_count=weeks[monday(today)],
    )
