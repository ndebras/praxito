from datetime import UTC, date, datetime, time, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis.domain import reminders, tasks, vacation, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.domain.users import ensure_user
from praxis.models import Vacation


@pytest.fixture
def actor(session: Session) -> Actor:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> "Clock":
    return Clock(monkeypatch)


class Clock:
    def __init__(self, monkeypatch: pytest.MonkeyPatch):
        self.monkeypatch = monkeypatch

    def on(self, day: int) -> None:
        """Noon UTC on that day of January 2027."""
        moment = datetime(2027, 1, day, 12, tzinfo=UTC)
        self.monkeypatch.setattr(views, "utcnow", lambda: moment)


def january(day: int) -> date:
    return date(2027, 1, day)


def test_no_reminder_during_a_vacation(session: Session, actor: Actor) -> None:
    for day in (10, 11):
        tasks.create_task(session, actor, "Pills", due_date=january(day), due_time=time(0, 40))
        task = tasks.create_task(session, actor, "Call", due_date=january(day))
        reminders.add_reminder(
            session, actor, task.id, remind_at=datetime(2027, 1, day - 1, 23, 10, tzinfo=UTC)
        )
    session.add(Vacation(owner_id=actor.user_id, start=january(1), end=january(10)))
    session.flush()
    # Both go off at 00:10 in Brussels: on the last day, then on the day of return.
    away = datetime(2027, 1, 9, 23, 11, tzinfo=UTC)
    assert reminders.due_reminders(session, away) == []
    assert len(reminders.due_reminders(session, away + timedelta(days=1))) == 2


def test_missed_reminders_do_not_go_off_on_return(
    session: Session, actor: Actor, clock: Clock
) -> None:
    tasks.create_task(session, actor, "Call", due_date=january(9), due_time=time(13, 0))
    clock.on(8)
    vacation.plan(session, actor, january(8), None)
    now = datetime(2027, 1, 9, 11, 45, tzinfo=UTC)
    assert reminders.due_reminders(session, now) == []
    clock.on(9)
    vacation.stop(session, actor)
    assert reminders.due_reminders(session, now + timedelta(minutes=1)) == []


def test_return(session: Session, actor: Actor, clock: Clock) -> None:
    clock.on(4)
    vacation.plan(session, actor, january(5), january(20))
    before = tasks.create_task(session, actor, "before", due_date=january(4))
    during = tasks.create_task(session, actor, "during", due_date=january(6))
    after = tasks.create_task(session, actor, "after", due_date=january(12))
    clock.on(8)
    assert vacation.back(session, actor) is None
    clock.on(12)
    vacation.stop(session, actor)
    assert vacation.current(session, actor) is None
    found = vacation.back(session, actor)
    assert found is not None
    assert (found.start, found.end, found.tasks) == (january(5), january(11), [during])
    assert before.id != after.id
    vacation.reviewed(session, actor)
    assert vacation.back(session, actor) is None


def test_nothing_to_review(session: Session, actor: Actor, clock: Clock) -> None:
    clock.on(4)
    vacation.plan(session, actor, january(4), january(5))
    clock.on(6)
    assert vacation.back(session, actor) is None
    # Due during the first one; not offered during the next one.
    task = tasks.create_task(session, actor, "late", due_date=january(5))
    vacation.plan(session, actor, january(6), None)
    assert vacation.back(session, actor) is None
    clock.on(9)
    vacation.stop(session, actor)
    found = vacation.back(session, actor)
    assert found is not None and found.tasks == [task]


def test_plan_change_and_drop(session: Session, actor: Actor, clock: Clock) -> None:
    clock.on(4)
    first = vacation.plan(session, actor, january(10), january(12))
    assert vacation.plan(session, actor, january(10), january(15)) is first
    vacation.stop(session, actor)
    assert vacation.away(session, actor) == vacation.Away()
    with pytest.raises(NotFoundError):
        vacation.stop(session, actor)
    with pytest.raises(InvalidError, match="before"):
        vacation.plan(session, actor, january(10), january(9))
    with pytest.raises(InvalidError, match="past"):
        vacation.plan(session, actor, january(1), january(3))


def test_api(client: TestClient) -> None:
    assert client.get("/api/v1/vacation").json() == {"current": None, "back": None}
    today = date.fromisoformat(client.get("/api/v1/views/today").json()["day"])
    ago = (today - timedelta(days=5)).isoformat()
    task = client.post("/api/v1/tasks", json={"content": "x", "due_date": ago}).json()
    planned = client.put("/api/v1/vacation", json={"start": ago}).json()
    assert planned == {"current": {"start": ago, "end": None, "active": True}, "back": None}
    ended = client.delete("/api/v1/vacation").json()
    assert ended["current"] is None
    assert [t["id"] for t in ended["back"]["tasks"]] == [task["id"]]
    assert client.post("/api/v1/vacation/reviewed").status_code == 204
    assert client.get("/api/v1/vacation").json()["back"] is None
