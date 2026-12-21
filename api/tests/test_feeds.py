from datetime import date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from icalendar import Calendar

from praxis.domain import feeds
from praxis.vault import Vault

FEEDS = "/api/v1/settings/feeds"


def add(client: TestClient, **task: object) -> dict[str, Any]:
    answer = client.post("/api/v1/tasks", json=task)
    assert answer.status_code == 201, answer.text
    created: dict[str, Any] = answer.json()
    return created


def read(client: TestClient, feed: dict[str, Any]) -> list[Any]:
    """The events behind a feed's link, as a calendar app without a session gets them."""
    path = feed["url"].removeprefix("http://localhost:8000")
    answer = TestClient(client.app).get(path)
    assert answer.status_code == 200
    assert answer.headers["content-type"] == "text/calendar; charset=utf-8"
    calendar = Calendar.from_ical(answer.content)
    assert calendar["X-WR-CALNAME"] == f"Praxito: {feed['name']}"
    return list(calendar.walk("VEVENT"))


def test_gives_the_tasks_of_a_project(client: TestClient) -> None:
    project = client.post("/api/v1/projects", json={"name": "Work"}).json()
    here = {"project_id": project["id"]}
    call = add(
        client,
        content="Call, Bob; now",
        description="About the **report**",
        due_date="2027-07-05",
        due_time="15:00",
        duration_minutes=45,
        priority=1,
        labels=["phone"],
        **here,
    )
    add(client, content="Rent", due_date="2027-01-05", **here)
    add(client, content="Overdue", due_date="2020-01-05", due_time="08:00", **here)
    add(client, content="No date", **here)
    add(client, content="Elsewhere", due_date="2027-01-05")
    done = add(client, content="Done", due_date="2027-01-05", **here)
    client.post(f"/api/v1/tasks/{done['id']}/complete")

    feed = client.post(FEEDS, json=here).json()
    assert (feed["name"], feed["whole_days"], feed["last_read_at"]) == ("Work", True, None)
    events = {str(e["SUMMARY"]): e for e in read(client, feed)}
    assert set(events) == {"Call, Bob; now", "Rent", "Overdue"}
    event = events["Call, Bob; now"]
    assert event["UID"] == f"{call['id']}@praxito"
    assert event.start.isoformat() == "2027-07-05T13:00:00+00:00"  # summer time
    assert event.end - event.start == timedelta(minutes=45)
    assert event["PRIORITY"] == 1
    assert event["CATEGORIES"].to_ical() == b"phone"
    link = f"http://localhost:8000/today?task={call['id']}"
    assert str(event["DESCRIPTION"]) == f"About the **report**\n\n{link}"
    assert (events["Rent"].start, events["Rent"].end) == (date(2027, 1, 5), date(2027, 1, 6))
    assert events["Overdue"].end - events["Overdue"].start == timedelta(minutes=30)
    assert client.get(FEEDS).json()[0]["last_read_at"] is not None

    # Without the tasks that have no time.
    changed = client.patch(f"{FEEDS}/{feed['id']}", json={"whole_days": False}).json()
    assert changed["url"] == feed["url"]
    assert len(read(client, changed)) == 2


def test_gives_a_filter_or_every_task(client: TestClient) -> None:
    add(client, content="Urgent", due_date="2027-01-05", priority=1)
    add(client, content="Later", due_date="2027-01-06")
    saved = client.post("/api/v1/filters", json={"name": "First", "query": "p1, all"}).json()
    one = client.post("/api/v1/filters", json={"name": "P1", "query": "p1"}).json()
    names = lambda feed: sorted(str(e["SUMMARY"]) for e in read(client, feed))  # noqa: E731
    assert names(client.post(FEEDS, json={"filter_id": one["id"]}).json()) == ["Urgent"]
    assert names(client.post(FEEDS, json={"filter_id": saved["id"]}).json()) == ["Later", "Urgent"]
    everything = client.post(FEEDS, json={}).json()
    assert everything["name"] == "All tasks"
    assert names(everything) == ["Later", "Urgent"]
    # A feed goes with its filter.
    client.delete(f"/api/v1/filters/{one['id']}")
    assert len(client.get(FEEDS).json()) == 2


def test_gives_the_later_dates_of_a_recurring_task(client: TestClient) -> None:
    today = datetime.now().date()
    task = add(client, content="Standup", due_date=str(today), recurrence_rule="FREQ=WEEKLY")
    events = read(client, client.post(FEEDS, json={}).json())
    assert 52 <= len(events) <= 54
    uids = [str(e["UID"]) for e in events]
    assert uids[0] == f"{task['id']}@praxito"
    assert len(set(uids)) == len(uids)
    assert events[1].start == events[0].start + timedelta(days=7)


def test_a_deleted_feed_stops_working(client: TestClient) -> None:
    feed = client.post(FEEDS, json={}).json()
    assert read(client, feed) == []
    path = feed["url"].removeprefix("http://localhost:8000")
    assert client.head(path).status_code == 200
    assert client.delete(f"{FEEDS}/{feed['id']}").status_code == 204
    assert client.get(path).status_code == 404
    assert client.delete(f"{FEEDS}/{feed['id']}").status_code == 404


def test_refuses_a_wrong_feed(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    assert client.post(FEEDS, json={"project_id": "x"}).status_code == 404
    assert client.post(FEEDS, json={"filter_id": "x"}).status_code == 404
    assert client.post(FEEDS, json={"project_id": "x", "filter_id": "y"}).status_code == 422
    monkeypatch.setattr(feeds, "MAX_FEEDS", 0)
    assert client.post(FEEDS, json={}).status_code == 422


def test_the_link_is_for_the_browser_only_and_kept_encrypted(client: TestClient) -> None:
    feed = client.post(FEEDS, json={}).json()
    client.app.state.vault = Vault("another secret")  # type: ignore[attr-defined]
    assert client.get(FEEDS).json()[0]["url"] is None
    assert read(client, feed) == []  # but it still works
    token = client.post("/api/v1/tokens", json={"name": "script"}).json()["token"]
    client.cookies.clear()
    answer = client.get(FEEDS, headers={"Authorization": f"Bearer {token}"})
    assert answer.status_code in (401, 403)
