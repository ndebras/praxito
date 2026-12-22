"""Vacation mode (PLA-10): no reminder goes out and no streak breaks; on return, the tasks
that were due meanwhile are rescheduled together.

There is at most one vacation planned or in progress. The past ones are kept: the streaks
are worked out from the whole history.
"""

from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Task, Vacation

ONE_DAY = timedelta(days=1)


@dataclass(frozen=True, slots=True)
class Away:
    """The first and last days of the vacations of a user."""

    periods: tuple[tuple[date, date | None], ...] = ()

    def on(self, day: date) -> bool:
        return self.during(day, day)

    def during(self, first: date, last: date) -> bool:
        """Whether one of these days, or more, was a vacation."""
        return any(start <= last and (end is None or first <= end) for start, end in self.periods)


def away(session: Session, actor: Actor) -> Away:
    rows = session.execute(
        select(Vacation.start, Vacation.end)
        .where(Vacation.owner_id == actor.user_id)
        .order_by(Vacation.start, Vacation.id)
    )
    return Away(tuple((start, end) for start, end in rows))


def current(session: Session, actor: Actor) -> Vacation | None:
    """The vacation in progress, or the one planned."""
    return session.scalars(
        select(Vacation).where(
            Vacation.owner_id == actor.user_id,
            or_(Vacation.end.is_(None), Vacation.end >= views.today(session, actor)),
        )
    ).one_or_none()


def plan(session: Session, actor: Actor, start: date, end: date | None) -> Vacation:
    """Plans a vacation, or changes the days of the one planned or in progress."""
    if end is not None and end < start:
        raise InvalidError("the last day is before the first one", field="end")
    if end is not None and end < views.today(session, actor):
        raise InvalidError("the last day is already past", field="end")
    vacation = current(session, actor)
    if vacation is None:
        vacation = Vacation(owner_id=actor.user_id)
        session.add(vacation)
    vacation.start, vacation.end = start, end
    session.flush()
    return vacation


def stop(session: Session, actor: Actor) -> None:
    """Ends the vacation in progress: today is the day of return. One that is only
    planned, or that starts today, is dropped."""
    vacation = current(session, actor)
    if vacation is None:
        raise NotFoundError("no vacation is planned or in progress")
    today = views.today(session, actor)
    if vacation.start >= today:
        session.delete(vacation)
    else:
        vacation.end = today - ONE_DAY
    session.flush()


def _to_review(session: Session, actor: Actor) -> list[Vacation]:
    return list(
        session.scalars(
            select(Vacation)
            .where(
                Vacation.owner_id == actor.user_id,
                Vacation.reviewed.is_(False),
                Vacation.end < views.today(session, actor),
            )
            .order_by(Vacation.start)
        )
    )


@dataclass(frozen=True, slots=True)
class Return:
    start: date
    end: date
    tasks: list[Task]


def back(session: Session, actor: Actor) -> Return | None:
    """The vacation that ended and the open tasks that were due during it, until they are
    dealt with; None when there are none."""
    ended = _to_review(session, actor)
    # Another one started since: nothing to do before the end of it.
    ongoing = current(session, actor)
    if not ended or (ongoing and ongoing.start <= views.today(session, actor)):
        return None
    zone = views.user_zone(session, actor)
    days = Away(tuple((v.start, v.end) for v in ended))
    due = [
        task
        for task in views.today_tasks(session, actor)
        if (day := views.local_due(task, zone)[0]) is not None and days.on(day)
    ]
    last = max(v.end for v in ended if v.end is not None)
    return Return(ended[0].start, last, due) if due else None


def reviewed(session: Session, actor: Actor) -> None:
    for vacation in _to_review(session, actor):
        vacation.reviewed = True
    session.flush()
