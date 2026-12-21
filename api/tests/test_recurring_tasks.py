"""Completing recurring tasks (M4): the task moves to its next date."""

from collections.abc import Callable
from datetime import UTC, date, datetime, time
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.domain import tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.domain.users import ensure_user
from praxis.main import create_app
from praxis.models import ActivityEvent, Task

BRUSSELS = ZoneInfo("Europe/Brussels")
SetNow = Callable[[datetime], None]


@pytest.fixture
def actor(session: Session) -> Actor:
    user = ensure_user(session, github_id=1036666, github_login="nicolas")
    return Actor(user_id=user.id, origin="web")


@pytest.fixture
def set_now(monkeypatch: pytest.MonkeyPatch) -> SetNow:
    """Freezes the clock used to find today's date in the user's zone."""

    def freeze(moment: datetime) -> None:
        monkeypatch.setattr(views, "utcnow", lambda: moment.astimezone(UTC))

    return freeze


def at(day: date, hour: int = 12) -> datetime:
    return datetime.combine(day, time(hour), BRUSSELS)


def actions(session: Session, task: Task) -> list[tuple[str, Any, Any]]:
    events = session.scalars(
        select(ActivityEvent).where(ActivityEvent.object_id == task.id).order_by(ActivityEvent.id)
    )
    return [(e.action, e.before, e.after) for e in events]


def recurring(session: Session, actor: Actor, rule: str, due: date, **fields: Any) -> Task:
    return tasks.create_task(
        session, actor, "Pay the rent", due_date=due, recurrence_rule=rule, **fields
    )


def test_rule_is_checked_and_series_anchored(session: Session, actor: Actor) -> None:
    task = recurring(session, actor, "rrule:freq=monthly", date(2027, 1, 31))
    assert task.recurrence_rule == "FREQ=MONTHLY"
    assert task.recurrence_start == date(2027, 1, 31)
    # Moving one occurrence keeps the series; a new rule starts a new one.
    tasks.update_task(session, actor, task.id, due_date=date(2027, 2, 3))
    assert task.recurrence_start == date(2027, 1, 31)
    tasks.update_task(session, actor, task.id, recurrence_rule="FREQ=MONTHLY")
    assert task.recurrence_start == date(2027, 1, 31)
    tasks.update_task(session, actor, task.id, recurrence_rule="FREQ=MONTHLY;INTERVAL=2")
    assert task.recurrence_start == date(2027, 2, 3)
    tasks.update_task(session, actor, task.id, recurrence_rule=None)
    assert task.recurrence_start is None
    with pytest.raises(InvalidError, match="FREQ must be") as error:
        tasks.update_task(session, actor, task.id, recurrence_rule="FREQ=HOURLY")
    assert error.value.field == "recurrence_rule"


def test_month_end_series(session: Session, actor: Actor, set_now: SetNow) -> None:
    task = recurring(session, actor, "FREQ=MONTHLY", date(2027, 1, 31))
    seen = []
    for _ in range(4):
        assert task.due_date is not None
        set_now(at(task.due_date))
        tasks.complete_task(session, actor, task.id)
        seen.append(task.due_date)
    assert seen == [date(2027, 2, 28), date(2027, 3, 31), date(2027, 4, 30), date(2027, 5, 31)]
    assert task.is_completed is False and task.completed_at is None
    assert actions(session, task)[1] == (
        "completed",
        {"due_date": "2027-01-31"},
        {"due_date": "2027-02-28"},
    )


def test_last_friday_and_overdue(session: Session, actor: Actor, set_now: SetNow) -> None:
    task = recurring(session, actor, "FREQ=MONTHLY;BYDAY=-1FR", date(2027, 1, 29))
    # Done six weeks late: the missed February occurrence is skipped.
    set_now(at(date(2027, 3, 12)))
    tasks.complete_task(session, actor, task.id)
    assert task.due_date == date(2027, 3, 26)


def test_from_completion(session: Session, actor: Actor, set_now: SetNow) -> None:
    task = recurring(
        session, actor, "FREQ=DAILY;INTERVAL=10", date(2027, 1, 1), recurrence_from_completion=True
    )
    # 23:30 on the 5th in Brussels: the completion day is the 5th, whatever UTC says.
    set_now(datetime(2027, 1, 5, 23, 30, tzinfo=BRUSSELS))
    tasks.complete_task(session, actor, task.id)
    assert task.due_date == date(2027, 1, 15)


def test_fixed_time_across_daylight_saving(session: Session, actor: Actor, set_now: SetNow) -> None:
    task = recurring(
        session,
        actor,
        "FREQ=DAILY",
        date(2027, 3, 27),
        due_time=time(9, 0),
        due_timezone="Europe/Brussels",
    )
    set_now(at(date(2027, 3, 27), 10))
    tasks.complete_task(session, actor, task.id)
    # 28 March 2027 is the switch to summer time: still 09:00 local, an hour earlier in UTC.
    assert (task.due_date, task.due_time, task.due_timezone) == (
        date(2027, 3, 28),
        time(9, 0),
        "Europe/Brussels",
    )
    assert views.local_due(task, BRUSSELS) == (date(2027, 3, 28), time(9, 0))
    utc = datetime.combine(task.due_date, task.due_time, BRUSSELS).astimezone(UTC)
    assert utc.time() == time(7, 0)


def test_end_of_series_completes(session: Session, actor: Actor, set_now: SetNow) -> None:
    task = recurring(
        session, actor, "FREQ=WEEKLY", date(2027, 1, 4), recurrence_until=date(2027, 1, 12)
    )
    set_now(at(date(2027, 1, 4)))
    tasks.complete_task(session, actor, task.id)
    assert task.due_date == date(2027, 1, 11) and not task.is_completed
    set_now(at(date(2027, 1, 11)))
    tasks.complete_task(session, actor, task.id)
    assert task.is_completed and task.due_date == date(2027, 1, 11)
    # Completing a completed task changes nothing.
    tasks.complete_task(session, actor, task.id)
    assert [a for a, _, _ in actions(session, task)] == ["created", "completed", "completed"]


def test_sub_tasks(session: Session, actor: Actor, set_now: SetNow) -> None:
    parent = recurring(session, actor, "FREQ=WEEKLY", date(2027, 1, 4))
    done = tasks.create_task(session, actor, "Check the bank", parent_id=parent.id)
    open_ = tasks.create_task(session, actor, "Transfer", parent_id=parent.id)
    tasks.complete_task(session, actor, done.id)
    set_now(at(date(2027, 1, 4)))
    tasks.complete_task(session, actor, parent.id)
    assert (done.is_completed, open_.is_completed) == (True, False)
    tasks.complete_task(session, actor, parent.id, reset_subtasks=True)
    assert parent.due_date == date(2027, 1, 18)
    assert (done.is_completed, done.completed_at, open_.is_completed) == (False, None, False)
    assert actions(session, done)[-1][0] == "reopened"


def test_api_complete_with_reset(
    database_url: str, monkeypatch: pytest.MonkeyPatch, set_now: SetNow
) -> None:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    client = TestClient(create_app())
    client.headers["X-CSRF-Token"] = client.post("/auth/test-login").json()["csrf_token"]
    set_now(at(date(2027, 1, 31)))
    task = client.post(
        "/api/v1/tasks",
        json={"content": "Rent", "due_date": "2027-01-31", "recurrence_rule": "FREQ=MONTHLY"},
    ).json()
    assert task["recurrence_start"] == "2027-01-31"
    child = client.post("/api/v1/tasks", json={"content": "Pay", "parent_id": task["id"]}).json()
    client.post(f"/api/v1/tasks/{child['id']}/complete")
    moved = client.post(f"/api/v1/tasks/{task['id']}/complete?reset_subtasks=true").json()
    assert (moved["due_date"], moved["is_completed"]) == ("2027-02-28", False)
    assert client.get(f"/api/v1/tasks/{child['id']}").json()["is_completed"] is False
    bad = client.patch(f"/api/v1/tasks/{task['id']}", json={"recurrence_rule": "every day"})
    assert bad.status_code == 422
    assert bad.json()["error"]["field"] == "recurrence_rule"
