from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis.domain import productivity, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.projects import create_project, get_inbox
from praxis.domain.users import ensure_user
from praxis.models import ActivityEvent, Task

TODAY = date(2021, 1, 6)  # a Wednesday


@pytest.fixture
def actor(session: Session, monkeypatch: pytest.MonkeyPatch) -> Actor:
    monkeypatch.setattr(views, "utcnow", lambda: datetime(2021, 1, 6, 12, tzinfo=UTC))
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


def complete(session: Session, actor: Actor, task: Task, at: datetime, **options: Any) -> None:
    """Completes a task, as if it was done at that moment."""
    known = {event.id for event in session.query(ActivityEvent)}
    tasks.complete_task(session, actor, task.id, **options)
    for event in session.query(ActivityEvent):
        if event.id not in known:
            event.occurred_at = at
    session.flush()


def moment(day: int, hour: int = 12) -> datetime:
    return datetime(2021, 1, day, hour, tzinfo=UTC)


def test_counts_by_day_week_and_project(session: Session, actor: Actor) -> None:
    work = create_project(session, actor, name="Work")
    for day in (4, 5, 5):
        task = tasks.create_task(session, actor, content="x", project_id=work.id)
        complete(session, actor, task, moment(day))
    # 23:30 UTC on Sunday is already Monday in Brussels.
    late = tasks.create_task(session, actor, content="late")
    complete(session, actor, late, moment(3, 23) + timedelta(minutes=30))
    old = tasks.create_task(session, actor, content="old")
    complete(session, actor, old, moment(6) - timedelta(days=60))

    found = productivity.productivity(session, actor)
    assert list(found.weeks.items()) == [
        (date(2020, 12, 14), 0),
        (date(2020, 12, 21), 0),
        (date(2020, 12, 28), 0),
        (date(2021, 1, 4), 4),
    ]
    assert len(found.days) == 24
    assert max(found.days) == TODAY
    assert (found.days[date(2021, 1, 4)], found.days[date(2021, 1, 5)]) == (2, 2)
    assert [(p.name, p.count) for p in found.projects] == [("Work", 3), ("Inbox", 1)]


def test_takes_back_what_was_undone(session: Session, actor: Actor) -> None:
    once = tasks.create_task(session, actor, content="once")
    complete(session, actor, once, moment(4))
    tasks.reopen_task(session, actor, once.id)
    assert productivity.completions(session, actor) == []

    daily = tasks.create_task(
        session, actor, content="daily", due_date=TODAY, recurrence_rule="FREQ=DAILY"
    )
    complete(session, actor, daily, moment(4))
    complete(session, actor, daily, moment(5))
    assert len(productivity.completions(session, actor)) == 2
    # Moved elsewhere, it is still done; back to the date it had, it is not.
    tasks.update_task(session, actor, daily.id, due_date=TODAY + timedelta(days=9))
    assert len(productivity.completions(session, actor)) == 2
    tasks.update_task(session, actor, daily.id, due_date=TODAY + timedelta(days=1))
    assert [c.day for c in productivity.completions(session, actor)] == [date(2021, 1, 4)]


def test_subtasks_reset_by_their_parent_were_done(session: Session, actor: Actor) -> None:
    parent = tasks.create_task(
        session, actor, content="parent", due_date=TODAY, recurrence_rule="FREQ=DAILY"
    )
    child = tasks.create_task(session, actor, content="child", parent_id=parent.id)
    complete(session, actor, child, moment(4))
    complete(session, actor, parent, moment(5), reset_subtasks=True)
    assert not child.is_completed
    assert len(productivity.completions(session, actor)) == 2


def test_a_deleted_task_was_done(session: Session, actor: Actor) -> None:
    inbox = get_inbox(session, actor)
    task = tasks.create_task(session, actor, content="x", priority=1)
    complete(session, actor, task, moment(4))
    tasks.delete_task(session, actor, task.id)
    session.flush()
    session.delete(task)
    session.flush()
    (found,) = productivity.completions(session, actor)
    assert (found.priority, found.project_id) == (1, inbox.id)


def test_api(client: TestClient) -> None:
    task = client.post("/api/v1/tasks", json={"content": "x"}).json()
    client.post(f"/api/v1/tasks/{task['id']}/complete")
    body = client.get("/api/v1/productivity?weeks=2").json()
    assert body["days"][-1] == {"day": body["today"], "count": 1}
    assert [week["count"] for week in body["weeks"]] == [0, 1]
    assert body["projects"] == [{"project_id": task["project_id"], "name": "Inbox", "count": 1}]
    assert client.get("/api/v1/productivity?weeks=0").status_code == 422
