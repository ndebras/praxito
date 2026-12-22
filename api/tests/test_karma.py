from datetime import UTC, date, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis.domain import karma, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.domain.karma import Goal
from praxis.domain.users import ensure_user
from praxis.models import ActivityEvent, Goals, Task, Vacation

TODAY = date(2021, 1, 15)  # a Friday


@pytest.fixture
def actor(session: Session, monkeypatch: pytest.MonkeyPatch) -> Actor:
    monkeypatch.setattr(views, "utcnow", lambda: datetime(2021, 1, 15, 12, tzinfo=UTC))
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


class Clock:
    """Runs changes as if they were made on a day of January 2021."""

    def __init__(self, session: Session):
        self.session = session
        self.known: set[str] = set()

    def on(self, day: int) -> None:
        """Dates what was just done."""
        for event in self.session.query(ActivityEvent):
            if event.id not in self.known:
                self.known.add(event.id)
                event.occurred_at = datetime(2021, 1, day, 12, tzinfo=UTC)
        self.session.flush()


@pytest.fixture
def clock(session: Session, actor: Actor) -> Clock:
    return Clock(session)


def done(session: Session, actor: Actor, clock: Clock, day: int, *priorities: int) -> None:
    for priority in priorities:
        task = tasks.create_task(session, actor, content="x", priority=priority)
        tasks.complete_task(session, actor, task.id)
    clock.on(day)


def goals(session: Session, actor: Actor, goal: Goal, since: date = date(2020, 1, 1)) -> None:
    session.add(
        Goals(
            owner_id=actor.user_id,
            since=since,
            daily=goal.daily,
            weekly=goal.weekly,
            days_off=list(goal.days_off),
        )
    )
    session.flush()


def test_points_by_priority(session: Session, actor: Actor, clock: Clock) -> None:
    done(session, actor, clock, 14, 1, 2, 3, 4)
    found = karma.karma(session, actor)
    assert found.points == 4 + 3 + 2 + 1
    assert found.days[date(2021, 1, 14)].count == 4
    assert karma.LEVELS[found.level][1] == "Beginner"


def test_undone_takes_the_points_back(session: Session, actor: Actor) -> None:
    task = tasks.create_task(session, actor, content="x", priority=1)
    tasks.complete_task(session, actor, task.id)
    tasks.reopen_task(session, actor, task.id)
    assert karma.karma(session, actor).points == 0


def test_goals_give_a_bonus(session: Session, actor: Actor, clock: Clock) -> None:
    goals(session, actor, Goal(daily=2, weekly=3, days_off=()))
    done(session, actor, clock, 11, 4, 4, 4)
    done(session, actor, clock, 12, 4)
    found = karma.karma(session, actor)
    assert found.days[date(2021, 1, 11)].bonus == karma.DAILY_BONUS + karma.WEEKLY_BONUS
    assert found.points == 4 + karma.DAILY_BONUS + karma.WEEKLY_BONUS


def test_streak_of_days(session: Session, actor: Actor, clock: Clock) -> None:
    goals(session, actor, Goal(daily=1, weekly=0, days_off=(6, 7)))
    # Friday 8, the weekend off, Monday to Thursday; today, Friday, is not over.
    for day in (6, 8, 11, 12, 13, 14):
        done(session, actor, clock, day, 4)
    assert karma.karma(session, actor).daily_streak == karma.Streak(5, 5)
    done(session, actor, clock, 15, 4)
    assert karma.karma(session, actor).daily_streak == karma.Streak(6, 6)


def test_a_missed_day_breaks_the_streak(session: Session, actor: Actor, clock: Clock) -> None:
    goals(session, actor, Goal(daily=1, weekly=0, days_off=()))
    for day in (8, 9, 10, 14):
        done(session, actor, clock, day, 4)
    assert karma.karma(session, actor).daily_streak == karma.Streak(1, 3)


def test_streak_of_weeks(session: Session, actor: Actor, clock: Clock) -> None:
    goals(session, actor, Goal(daily=0, weekly=2, days_off=()))
    done(session, actor, clock, 1, 4, 4)
    done(session, actor, clock, 5, 4, 4)
    done(session, actor, clock, 12, 4)
    found = karma.karma(session, actor)
    assert (found.weekly_streak, found.week_count) == (karma.Streak(2, 2), 1)
    assert found.daily_streak == karma.Streak(0, 0)


def late_task(session: Session, actor: Actor, clock: Clock, due: int, given: int) -> Task:
    task = tasks.create_task(session, actor, content="x", due_date=date(2021, 1, due))
    clock.on(given)
    return task


def test_late_tasks_cost_a_point(session: Session, actor: Actor, clock: Clock) -> None:
    late_task(session, actor, clock, due=10, given=1)
    late_task(session, actor, clock, due=11, given=1)  # only 4 days late
    done(session, actor, clock, 9, 1)
    found = karma.karma(session, actor)
    assert found.days[TODAY].late == 1
    assert found.points == 3


def test_a_task_costs_once_per_date(session: Session, actor: Actor, clock: Clock) -> None:
    task = late_task(session, actor, clock, due=2, given=1)
    # Renaming it changes nothing; moving it after the fifth day comes too late.
    tasks.update_task(session, actor, task.id, content="renamed")
    clock.on(4)
    tasks.update_task(session, actor, task.id, due_date=date(2021, 1, 9))
    clock.on(8)
    days = karma.late_days(session, actor, TODAY, views.user_zone(session, actor))
    assert days == [date(2021, 1, 7), date(2021, 1, 14)]


def test_rescheduled_or_completed_in_time(session: Session, actor: Actor, clock: Clock) -> None:
    moved = late_task(session, actor, clock, due=2, given=1)
    tasks.update_task(session, actor, moved.id, due_date=date(2021, 1, 20))
    completed = tasks.create_task(session, actor, content="y", due_date=date(2021, 1, 2))
    tasks.complete_task(session, actor, completed.id)
    deleted = tasks.create_task(session, actor, content="z", due_date=date(2021, 1, 2))
    tasks.delete_task(session, actor, deleted.id)
    clock.on(6)
    # Given a date long past: not late by five days on purpose.
    late_task(session, actor, clock, due=1, given=14)
    zone = views.user_zone(session, actor)
    assert karma.late_days(session, actor, TODAY, zone) == []


def test_a_recurring_task_done_in_time(session: Session, actor: Actor, clock: Clock) -> None:
    task = tasks.create_task(
        session,
        actor,
        content="x",
        due_date=date(2021, 1, 2),
        recurrence_rule="FREQ=WEEKLY",
    )
    clock.on(1)
    tasks.complete_task(session, actor, task.id)
    clock.on(3)
    zone = views.user_zone(session, actor)
    # The date it had is over, the next one is yet to come.
    assert task.due_date is not None and task.due_date > TODAY
    assert karma.late_days(session, actor, TODAY, zone) == []


def test_a_vacation_pauses_streaks_and_lateness(
    session: Session, actor: Actor, clock: Clock
) -> None:
    goals(session, actor, Goal(daily=1, weekly=1, days_off=()))
    late_task(session, actor, clock, due=4, given=1)
    done(session, actor, clock, 1, 4)
    done(session, actor, clock, 13, 4)
    done(session, actor, clock, 14, 4)
    before = karma.karma(session, actor)
    assert (before.daily_streak.current, before.weekly_streak.current) == (2, 1)
    assert before.days[date(2021, 1, 9)].late == 1
    session.add(Vacation(owner_id=actor.user_id, start=date(2021, 1, 2), end=date(2021, 1, 12)))
    session.flush()
    found = karma.karma(session, actor)
    assert (found.daily_streak.current, found.weekly_streak.current) == (3, 2)
    assert found.points == before.points + 1


def test_new_goals_leave_the_past(session: Session, actor: Actor, clock: Clock) -> None:
    goals(session, actor, Goal(daily=1, weekly=0, days_off=()))
    done(session, actor, clock, 13, 4)
    done(session, actor, clock, 14, 4)
    karma.set_goals(session, actor, Goal(daily=8, weekly=40, days_off=(7, 7)))
    found = karma.karma(session, actor)
    assert found.goal == Goal(8, 40, (7,))
    assert found.daily_streak.current == 2
    karma.set_goals(session, actor, Goal(daily=9, weekly=40, days_off=()))
    assert karma.karma(session, actor).goal.daily == 9


@pytest.mark.parametrize("goal", [Goal(daily=-1), Goal(weekly=1001), Goal(days_off=(8,))])
def test_refuses_impossible_goals(session: Session, actor: Actor, goal: Goal) -> None:
    with pytest.raises(InvalidError):
        karma.set_goals(session, actor, goal)


def test_the_last_days_only_start_when_needed(session: Session, actor: Actor) -> None:
    found = karma.karma(session, actor)
    assert list(found.days) == [TODAY]
    assert (found.points, found.daily_streak) == (0, karma.Streak(0, 0))


def test_a_new_day_is_worked_out_again(
    session: Session, actor: Actor, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert karma.karma(session, actor).today == TODAY
    tomorrow = datetime(2021, 1, 15, 12, tzinfo=UTC) + timedelta(days=1)
    monkeypatch.setattr(views, "utcnow", lambda: tomorrow)
    assert karma.karma(session, actor).today == tomorrow.date()


def test_api(client: TestClient) -> None:
    goal = {"daily": 1, "weekly": 0, "days_off": [7, 6]}
    assert client.put("/api/v1/settings/goals", json=goal).json()["days_off"] == [6, 7]
    task = client.post("/api/v1/tasks", json={"content": "x", "priority": 1}).json()
    client.post(f"/api/v1/tasks/{task['id']}/complete")
    body = client.get("/api/v1/karma").json()
    assert body["points"] == 4 + karma.DAILY_BONUS
    assert (body["level"], body["next_level"], body["next_level_points"]) == (
        "Beginner",
        "Novice",
        100,
    )
    assert body["goals"] == {"daily": 1, "weekly": 0, "days_off": [6, 7]}
    assert (body["today_count"], body["week_count"]) == (1, 1)
    assert body["daily_streak"] == {"current": 1, "best": 1}
    assert body["days"][-1]["bonus"] == karma.DAILY_BONUS
    refused = client.put("/api/v1/settings/goals", json=goal | {"days_off": [9]})
    assert refused.status_code == 422
