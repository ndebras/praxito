import ssl
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient
from pywebpush import WebPushException
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis import notify, vapid, worker
from praxis.db import utcnow
from praxis.domain import quick_add, reminders, tasks
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.domain.users import ensure_user
from praxis.models import ActivityEvent, PushSubscription, Task, UserSettings
from praxis.settings import Settings


@pytest.fixture
def actor(session: Session) -> Actor:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


def change_settings(session: Session, actor: Actor, **fields: Any) -> None:
    for key, value in fields.items():
        setattr(session.get_one(UserSettings, actor.user_id), key, value)
    session.commit()


def settings(**fields: Any) -> Settings:
    return Settings(**{"environment": "test", **fields})


def test_reminder_rules(session: Session, actor: Actor) -> None:
    timed = tasks.create_task(
        session, actor, "Call", due_date=date(2027, 1, 6), due_time=time(15, 0)
    )
    plain = tasks.create_task(session, actor, "Read")
    soon = utcnow() + timedelta(hours=1)
    first = reminders.add_reminder(session, actor, timed.id, minutes_before=30)
    reminders.add_reminder(session, actor, plain.id, remind_at=soon)
    assert reminders.list_reminders(session, actor, timed.id) == [first]
    for kwargs, message in [
        ({}, "either a moment"),
        ({"remind_at": soon, "minutes_before": 5}, "either a moment"),
        ({"remind_at": datetime(2027, 1, 1, 9)}, "time zone"),
        ({"remind_at": utcnow() - timedelta(minutes=1)}, "past"),
        ({"minutes_before": -1}, "7 days"),
    ]:
        with pytest.raises(InvalidError, match=message):
            reminders.add_reminder(session, actor, timed.id, **kwargs)
    with pytest.raises(InvalidError, match="no time"):
        reminders.add_reminder(session, actor, plain.id, minutes_before=10)
    for _ in range(9):
        reminders.add_reminder(session, actor, timed.id, minutes_before=1)
    with pytest.raises(InvalidError, match="at most 10"):
        reminders.add_reminder(session, actor, timed.id, minutes_before=1)
    reminders.delete_reminder(session, actor, first.id)
    with pytest.raises(NotFoundError):
        reminders.delete_reminder(session, actor, first.id)


def test_due_reminders_follow_the_task(session: Session, actor: Actor) -> None:
    change_settings(session, actor, auto_reminder_minutes=None)
    # 15:00 in Brussels on 6 January 2027 is 14:00 UTC.
    fields = quick_add.parse_due(session, actor, "every day 15:00")
    daily = tasks.create_task(session, actor, "Pills", **fields)
    daily.due_date = date(2027, 1, 6)
    fixed = tasks.create_task(
        session, actor, "Flight", due_date=date(2027, 1, 6), due_time=time(9, 0), due_timezone="UTC"
    )
    before = reminders.add_reminder(session, actor, daily.id, minutes_before=10)
    on_time = reminders.add_reminder(session, actor, fixed.id, minutes_before=0)
    at = reminders.add_reminder(session, actor, fixed.id, remind_at=utcnow() + timedelta(days=1))
    session.flush()

    def due(now: datetime) -> list[str]:
        found = reminders.due_reminders(session, now)
        for item in found:
            reminders.mark_sent(item)
        return [item.reminder.id for item in found if item.reminder]

    assert due(datetime(2027, 1, 6, 8, 59, tzinfo=UTC)) == []
    assert due(datetime(2027, 1, 6, 9, 0, tzinfo=UTC)) == [on_time.id]
    assert due(datetime(2027, 1, 6, 9, 30, tzinfo=UTC)) == []  # already sent
    assert due(datetime(2027, 1, 6, 13, 50, tzinfo=UTC)) == [before.id]
    tasks.complete_task(session, actor, daily.id)  # moves to the 7th
    assert daily.due_date == date(2027, 1, 7)
    assert due(datetime(2027, 1, 7, 13, 51, tzinfo=UTC)) == [before.id]
    # Missed by more than an hour: skipped, not sent late.
    at.remind_at = datetime(2027, 1, 7, 10, 0, tzinfo=UTC)
    assert due(datetime(2027, 1, 7, 12, 0, tzinfo=UTC)) == []
    assert at.sent_for == datetime(2027, 1, 7, 10, 0, tzinfo=UTC)
    fixed.due_time = None  # a reminder before a task without time never goes off
    on_time.sent_for = None
    assert due(datetime(2027, 1, 8, 9, 0, tzinfo=UTC)) == []


def test_postponed_reminders(session: Session, actor: Actor) -> None:
    fields = quick_add.parse_due(session, actor, "every day 15:00")
    task = tasks.create_task(session, actor, "Pills", **fields)
    task.due_date = date(2030, 1, 6)
    before = reminders.add_reminder(session, actor, task.id, minutes_before=60)
    session.flush()

    def due(*when: int) -> list[tuple[str | None, datetime]]:
        found = reminders.due_reminders(session, datetime(*when, tzinfo=UTC))
        for item in found:
            reminders.mark_sent(item)
        return [(i.reminder and i.reminder.id, i.moment.astimezone(UTC)) for i in found]

    # Before it goes off: 15:00 in Brussels is 14:00 UTC, so 13:00 and 13:30 (automatic).
    until = datetime(2030, 1, 6, 13, 10, tzinfo=UTC)
    later = reminders.postpone(session, actor, task.id, until, reminder_id=before.id)
    assert later.remind_at == until and before.minutes_before == 60
    evening = datetime(2030, 1, 6, 19, 0, tzinfo=UTC)
    automatic = reminders.postpone(session, actor, task.ref, evening)
    assert due(2030, 1, 6, 13, 5) == []
    assert due(2030, 1, 6, 13, 35) == [(later.id, until)]
    # The notification again: a reminder at a moment moves, none is added.
    again = datetime(2030, 1, 6, 13, 45, tzinfo=UTC)
    moved = reminders.postpone(session, actor, task.id, again, reminder_id=later.id, gone_off=True)
    assert moved.id == later.id
    assert due(2030, 1, 6, 13, 46) == [(later.id, again)]
    assert due(2030, 1, 6, 19, 0) == [(automatic.id, evening)]
    # The next day, the reminders before the task are back, also when the notification of
    # the day before is put off after the task was completed.
    tasks.complete_task(session, actor, task.id)
    session.delete(automatic)
    reminders.postpone(session, actor, task.id, evening, reminder_id=before.id, gone_off=True)
    assert [moment.hour for _, moment in due(2030, 1, 7, 13, 0)] == [13]
    task.updated_at = datetime(2030, 1, 7, tzinfo=UTC)
    assert due(2030, 1, 7, 13, 30) == [(None, datetime(2030, 1, 7, 13, 30, tzinfo=UTC))]


def test_a_reminder_put_off_ends_with_its_occurrence(session: Session, actor: Actor) -> None:
    fields = quick_add.parse_due(session, actor, "every day 15:00")
    task = tasks.create_task(session, actor, "Pills", **fields)
    first = date(2030, 1, 6)
    tasks.update_task(session, actor, task.id, due_date=first)
    before = reminders.add_reminder(session, actor, task.id, minutes_before=60)
    chosen = reminders.add_reminder(
        session, actor, task.id, remind_at=datetime(2030, 1, 20, 8, 0, tzinfo=UTC)
    )
    evening = datetime(2030, 1, 6, 19, 0, tzinfo=UTC)
    later = reminders.postpone(session, actor, task.id, evening, reminder_id=before.id)

    def shown() -> list[str]:
        return [r.id for r in reminders.list_reminders(session, actor, task.id)]

    def rings(when: datetime) -> list[str | None]:
        found = reminders.due_reminders(session, when)
        return [item.reminder and item.reminder.id for item in found]

    # Moved by hand, the occurrence keeps it.
    tasks.update_task(session, actor, task.id, due_date=date(2030, 1, 7))
    session.expire_all()
    assert later.id in shown() and rings(evening) == [later.id]
    tasks.update_task(session, actor, task.id, due_date=first)
    session.expire_all()
    # Done: it neither shows nor goes off; the others stay.
    tasks.complete_task(session, actor, task.id)
    assert task.due_date is not None and task.due_date > first
    assert shown() == [before.id, chosen.id] and rings(evening) == []
    # Undo puts the date back, and the reminder with it.
    tasks.update_task(session, actor, task.id, due_date=first)
    session.expire_all()
    assert later.id in shown() and rings(evening) == [later.id]

    # A reminder at a moment, put off once it has gone off, ends with the occurrence too;
    # still to come, it only moves.
    night = datetime(2030, 1, 6, 21, 0, tzinfo=UTC)
    reminders.postpone(session, actor, task.id, night, reminder_id=chosen.id)
    assert chosen.occurrence is None
    reminders.postpone(session, actor, task.id, night, reminder_id=chosen.id, gone_off=True)
    assert chosen.occurrence == first
    # Given another time by hand, it is still for this occurrence; made a rule, for all.
    reminders.change_reminder(session, actor, later.id, remind_at=night)
    assert later.occurrence == first
    tasks.complete_task(session, actor, task.id)
    assert shown() == [before.id]
    tasks.update_task(session, actor, task.id, due_date=first)
    reminders.change_reminder(session, actor, later.id, minutes_before=5)
    tasks.complete_task(session, actor, task.id)
    assert shown() == [before.id, later.id]


def test_postponing_is_refused(session: Session, actor: Actor) -> None:
    task = tasks.create_task(session, actor, "Read")
    other = tasks.create_task(session, actor, "Write")
    soon = utcnow() + timedelta(hours=1)
    reminder = reminders.add_reminder(session, actor, task.id, remind_at=soon)
    with pytest.raises(NotFoundError):
        reminders.postpone(session, actor, other.id, soon, reminder_id=reminder.id)
    with pytest.raises(InvalidError, match="past"):
        reminders.postpone(session, actor, task.id, utcnow(), reminder_id=reminder.id)
    with pytest.raises(InvalidError, match="no time"):
        reminders.change_reminder(session, actor, reminder.id, minutes_before=5)
    tasks.complete_task(session, actor, task.id)
    with pytest.raises(InvalidError, match="completed"):
        reminders.postpone(session, actor, task.id, soon, reminder_id=reminder.id)


def test_the_reminder_meant(session: Session, actor: Actor) -> None:
    now = utcnow()
    task = tasks.create_task(session, actor, "Read")
    assert reminders.one_to_postpone(session, actor, task) is None

    def add(hours: float) -> str:
        reminder = reminders.add_reminder(
            session, actor, task.id, remind_at=now + timedelta(days=1)
        )
        reminder.remind_at = now + timedelta(hours=hours)
        session.flush()
        return reminder.id

    def meant() -> str | None:
        found = reminders.one_to_postpone(session, actor, task)
        return found.reminder.id if found and found.reminder else None

    old = add(-50)
    assert meant() == old  # nothing else
    add(5)
    coming = add(2)
    assert meant() == coming
    recent = add(-1)
    assert meant() == recent


def test_worker_sends_by_push_and_email(
    session: Session, actor: Actor, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = tasks.create_task(session, actor, "Call Bob", description="About the roof")
    reminder = reminders.add_reminder(
        session, actor, task.id, remind_at=utcnow() + timedelta(minutes=5)
    )
    gone = PushSubscription(
        owner_id=actor.user_id, endpoint="https://push/gone", p256dh="k", auth="a"
    )
    alive = PushSubscription(
        owner_id=actor.user_id, endpoint="https://push/ok", p256dh="k", auth="a"
    )
    flaky = PushSubscription(
        owner_id=actor.user_id, endpoint="https://push/flaky", p256dh="k", auth="a"
    )
    session.add_all([gone, alive, flaky])
    session.commit()

    pushed: list[dict[str, Any]] = []

    def fake_webpush(**kwargs: Any) -> None:
        endpoint = kwargs["subscription_info"]["endpoint"]
        if endpoint.endswith("gone"):
            raise WebPushException("gone", response=MagicMock(status_code=410))
        if endpoint.endswith("flaky"):
            raise WebPushException("busy", response=MagicMock(status_code=503))
        pushed.append(kwargs)

    smtp = MagicMock()
    monkeypatch.setattr(notify, "webpush", fake_webpush)
    monkeypatch.setattr(notify.smtplib, "SMTP", smtp)
    config = settings(
        vapid_public_key="pub",
        vapid_private_key="priv",
        smtp_host="smtp.example.org",
        smtp_user="me@example.org",
        smtp_password="secret",  # noqa: S106 (test value)
        notify_email="me@example.org",
    )
    change_settings(session, actor, reminder_email="always")
    assert worker.send_reminders(config, utcnow() + timedelta(minutes=6)) == 1
    assert len(pushed) == 1 and '"title": "Call Bob"' in pushed[0]["data"]
    assert f'"task_id": "{task.id}", "reminder_id": "{reminder.id}"' in pushed[0]["data"]
    assert pushed[0]["vapid_private_key"] == "priv"
    context = smtp.return_value.__enter__.return_value.starttls.call_args.kwargs["context"]
    assert context.verify_mode == ssl.CERT_REQUIRED and context.check_hostname
    sent = smtp.return_value.__enter__.return_value.send_message.call_args.args[0]
    assert sent["Subject"] == "Praxito: Call Bob" and "About the roof" in sent.get_content()

    session.expire_all()
    endpoints = {s.endpoint: s.last_error for s in session.scalars(select(PushSubscription))}
    assert endpoints["https://push/ok"] is None and set(endpoints) == {
        "https://push/ok",
        "https://push/flaky",
    }
    assert "busy" in str(endpoints["https://push/flaky"])
    assert session.get(type(reminder), reminder.id).sent_for is not None  # type: ignore[union-attr]
    assert worker.send_reminders(config, utcnow() + timedelta(minutes=7)) == 0

    # SMTP down: the push still goes and the reminder counts as sent.
    smtp.side_effect = OSError("down")
    other = tasks.create_task(session, actor, "Other")
    reminders.add_reminder(session, actor, other.id, remind_at=utcnow() + timedelta(minutes=5))
    session.commit()
    assert worker.send_reminders(config, utcnow() + timedelta(minutes=6)) == 1
    # Without settings, nothing is sent but reminders still go off.
    assert (
        notify.send_push(session, settings(), actor.user_id, notify.Message("a", "b", "c", "d"))
        == 0
    )
    assert notify.send_email(settings(), notify.Message("a", "b", "c", "d")) is False


def test_automatic_reminders(session: Session, actor: Actor) -> None:
    def at(hour: int, minute: int, day: int = 6) -> datetime:
        return datetime(2027, 1, day, hour, minute, tzinfo=UTC)

    def due(now: datetime) -> list[str]:
        found = reminders.due_reminders(session, now)
        for item in found:
            reminders.mark_sent(item)
        session.commit()
        return [item.task.content for item in found]

    fields = quick_add.parse_due(session, actor, "every day 15:00")
    daily = tasks.create_task(session, actor, "Pills", **fields)
    daily.due_date = date(2027, 1, 6)  # 14:00 UTC
    quiet = tasks.create_task(
        session, actor, "Quiet", due_date=date(2027, 1, 6), due_time=time(15), auto_reminder=False
    )
    tasks.create_task(session, actor, "No time", due_date=date(2027, 1, 6))
    session.commit()
    changed = daily.updated_at

    assert due(at(13, 29)) == []
    assert due(at(13, 30)) == ["Pills"]
    assert due(at(13, 31)) == []
    assert daily.updated_at == changed  # the task itself did not change
    assert reminders.automatic_minutes(session, daily) == 30
    assert reminders.automatic_minutes(session, quiet) is None

    # The next occurrence has its own; one chosen for the same moment is enough.
    tasks.complete_task(session, actor, daily.id)
    reminders.add_reminder(session, actor, daily.id, minutes_before=30)
    assert due(at(13, 30, day=7)) == ["Pills"]
    assert due(at(13, 31, day=7)) == []

    # Too late after a stop, or a task set after its reminder's moment: nothing.
    daily.due_date = date(2027, 1, 8)
    session.commit()
    assert due(at(14, 31, day=8)) == []
    daily.due_date = date(2027, 1, 9)
    daily.updated_at = at(13, 45, day=9)
    reminders.list_reminders(session, actor, daily.id)[0].minutes_before = 0
    session.commit()
    assert due(at(13, 46, day=9)) == []
    change_settings(session, actor, auto_reminder_minutes=None)
    daily.due_date = date(2027, 1, 10)
    session.commit()
    assert due(at(13, 30, day=10)) == []


@pytest.mark.parametrize(
    ("choice", "pushed", "emailed"),
    [("never", 0, 0), ("fallback", 0, 1), ("fallback", 1, 0), ("always", 1, 1)],
)
def test_reminder_email_choice(
    session: Session,
    actor: Actor,
    monkeypatch: pytest.MonkeyPatch,
    choice: str,
    pushed: int,
    emailed: int,
) -> None:
    change_settings(session, actor, reminder_email=choice)
    task = tasks.create_task(session, actor, "Call")
    reminders.add_reminder(session, actor, task.id, remind_at=utcnow() + timedelta(minutes=5))
    session.commit()
    email = MagicMock()
    monkeypatch.setattr(notify, "send_push", lambda *_: pushed)
    monkeypatch.setattr(notify, "send_email", email)
    assert worker.send_reminders(settings(), utcnow() + timedelta(minutes=6)) == 1
    assert email.call_count == emailed


def test_reminder_settings_api(client: TestClient) -> None:
    me = client.get("/api/v1/me").json()
    assert (me["auto_reminder_minutes"], me["reminder_email"]) == (30, "fallback")
    url = "/api/v1/settings/reminders"
    changed = client.patch(url, json={"auto_reminder_minutes": 10}).json()
    assert changed == {"auto_reminder_minutes": 10, "reminder_email": "fallback"}
    client.patch(url, json={"auto_reminder_minutes": None, "reminder_email": "never"})
    me = client.get("/api/v1/me").json()
    assert (me["auto_reminder_minutes"], me["reminder_email"]) == (None, "never")
    for wrong in ({"auto_reminder_minutes": -1}, {"reminder_email": "often"}):
        assert client.patch(url, json=wrong).status_code == 422

    task = client.post("/api/v1/tasks", json={"content": "Call"}).json()
    assert task["auto_reminder"] is True
    off = client.patch(f"/api/v1/tasks/{task['id']}", json={"auto_reminder": False}).json()
    assert off["auto_reminder"] is False


def test_worker_rounds_and_trash_purge(session: Session, actor: Actor) -> None:
    old = tasks.create_task(session, actor, "Old")
    child = tasks.create_task(session, actor, "Child", parent_id=old.id)
    recent = tasks.create_task(session, actor, "Recent")
    for task in (old, child, recent):
        tasks.delete_task(session, actor, task.id) if task is not child else None
    old.deleted_at = utcnow() - timedelta(days=31)
    child.deleted_at = old.deleted_at
    session.commit()
    runner = worker.Worker(settings(worker_interval_seconds=1))
    runner.round()
    assert runner.last_purge is not None
    session.expire_all()
    assert [t.content for t in session.scalars(select(Task))] == ["Recent"]
    events = session.scalars(select(ActivityEvent).where(ActivityEvent.action == "purged"))
    assert [(e.origin, e.client) for e in events] == [("system", "trash purge")]
    runner.round()  # no purge again so soon
    runner.start()
    runner.close()
    assert not runner.thread.is_alive()


def test_worker_survives_a_failed_round(monkeypatch: pytest.MonkeyPatch) -> None:
    runner = worker.Worker(settings(worker_interval_seconds=0))
    calls = []

    def fail() -> None:
        calls.append(1)
        runner.stop.set()
        raise RuntimeError("boom")

    monkeypatch.setattr(runner, "round", fail)
    runner.run()
    assert calls == [1]


def test_vapid_keys(capsys: pytest.CaptureFixture[str]) -> None:
    public, private = vapid.new_keys()
    assert len(public) == 87 and len(private) == 43
    vapid.main()
    assert capsys.readouterr().out.startswith("PRAXIS_VAPID_PUBLIC_KEY=")


def test_reminder_and_push_routes(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    task = client.post(
        "/api/v1/tasks", json={"content": "Call", "due_date": "2030-01-06", "due_time": "15:00"}
    ).json()
    url = f"/api/v1/tasks/{task['id']}/reminders"
    created = client.post(url, json={"minutes_before": 15})
    assert created.status_code == 201, created.text
    assert client.post(url, json={"remind_at": "2030-01-06T08:00:00+01:00"}).status_code == 201
    assert [r["minutes_before"] for r in client.get(url).json()] == [15, None]
    one = f"/api/v1/reminders/{created.json()['id']}"
    assert client.patch(one, json={"minutes_before": 45}).json()["minutes_before"] == 45
    until = "2030-01-06T14:30:00Z"
    later = client.post(f"{url}/postpone", json={"until": until}).json()
    assert later["remind_at"] == until and later["minutes_before"] is None
    shown = client.get(f"/api/v1/tasks/{task['id']}").json()
    assert shown["auto_sent_for"] == "2030-01-06T13:30:00Z"  # skipped this time
    again = client.post(f"{url}/postpone", json={"minutes": 10, "reminder_id": later["id"]})
    assert again.json()["id"] == later["id"] and again.json()["remind_at"] < until
    for wrong in [{}, {"minutes": 10, "until": until}, {"minutes": 0}]:
        assert client.post(f"{url}/postpone", json=wrong).status_code == 422
    assert client.delete(f"/api/v1/reminders/{later['id']}").status_code == 204
    assert client.delete(one).status_code == 204
    assert client.post(url, json={}).status_code == 422

    assert client.get("/api/v1/push/config").json() == {"public_key": None, "email": False}
    monkeypatch.setenv("PRAXIS_VAPID_PUBLIC_KEY", "pub")
    monkeypatch.setenv("PRAXIS_VAPID_PRIVATE_KEY", "priv")
    assert client.get("/api/v1/push/config").json()["public_key"] == "pub"
    subscription = {"endpoint": "https://push.example/1", "keys": {"p256dh": "k", "auth": "a"}}
    for _ in range(2):  # subscribing again updates the same row
        assert client.post("/api/v1/push/subscriptions", json=subscription).status_code == 204
    monkeypatch.setattr(notify, "webpush", lambda **kwargs: None)
    assert client.post("/api/v1/push/test").json() == {"push": 1, "email": False}
    refused = {"endpoint": "http://insecure", "keys": {"p256dh": "k", "auth": "a"}}
    assert client.post("/api/v1/push/subscriptions", json=refused).status_code == 422
    unsubscribe = client.post(
        "/api/v1/push/unsubscribe", json={"endpoint": subscription["endpoint"]}
    )
    assert unsubscribe.status_code == 204
    assert client.post("/api/v1/push/test").json()["push"] == 0
    client.post("/api/v1/push/unsubscribe", json={"endpoint": "https://unknown"})


def test_install_worker_runs_with_the_app(monkeypatch: pytest.MonkeyPatch) -> None:
    from fastapi import FastAPI

    started: list[str] = []
    monkeypatch.setattr(worker.Worker, "start", lambda self: started.append("start"))
    monkeypatch.setattr(worker.Worker, "close", lambda self: started.append("close"))
    app = FastAPI()
    worker.install_worker(app, settings(environment="dev"))
    with TestClient(app):
        assert started == ["start"]
    assert started == ["start", "close"]
    off = FastAPI()
    worker.install_worker(off, settings())
    with TestClient(off):
        pass
    assert started == ["start", "close"]
