"""Calendar view (VUE-02): tasks on their day, next dates of recurring tasks."""

from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from praxis.domain import views
from praxis.recurrence import future_dates

NOW = datetime(2027, 1, 6, 11, 0, tzinfo=UTC)  # a Wednesday


@pytest.fixture(autouse=True)
def frozen(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(views, "utcnow", lambda: NOW)


def add(client: TestClient, content: str, **fields: Any) -> dict[str, Any]:
    response = client.post("/api/v1/tasks", json={"content": content, **fields})
    assert response.status_code == 201, response.text
    task: dict[str, Any] = response.json()
    return task


def calendar(client: TestClient, **params: Any) -> list[tuple[str, str, str | None, bool]]:
    response = client.get("/api/v1/views/calendar", params={"start": "2027-01-04", **params})
    assert response.status_code == 200, response.text
    body = response.json()
    names = {t["id"]: t["content"] for t in body["tasks"]}
    assert set(names) == {e["task_id"] for e in body["entries"]}
    return [(names[e["task_id"]], e["day"], e["time"], e["projected"]) for e in body["entries"]]


def test_places_tasks_of_the_range(client: TestClient) -> None:
    add(client, "Call", due_date="2027-01-05", due_time="15:00")
    add(client, "Bill", due_date="2027-01-05")
    add(client, "Later", due_date="2027-01-11")
    add(client, "Someday")
    # 01:00 in Tokyo on the 11th is 17:00 in Brussels on the 10th.
    add(client, "Tokyo", due_date="2027-01-11", due_time="01:00", due_timezone="Asia/Tokyo")
    assert calendar(client) == [
        ("Bill", "2027-01-05", None, False),
        ("Call", "2027-01-05", "15:00:00", False),
        ("Tokyo", "2027-01-10", "17:00:00", False),
    ]
    assert len(calendar(client, days=8)) == 4


def test_projects_the_next_dates_of_recurring_tasks(client: TestClient) -> None:
    add(client, "Standup", due_date="2027-01-08", due_time="09:00", recurrence_rule="FREQ=DAILY")
    assert calendar(client) == [
        ("Standup", "2027-01-08", "09:00:00", False),
        ("Standup", "2027-01-09", "09:00:00", True),
        ("Standup", "2027-01-10", "09:00:00", True),
    ]
    # A week after the due date holds projections only.
    assert {e[3] for e in calendar(client, start="2027-02-01")} == {True}


def test_projection_ends_with_the_series(client: TestClient) -> None:
    add(
        client,
        "Pills",
        due_date="2027-01-06",
        recurrence_rule="FREQ=DAILY",
        recurrence_until="2027-01-07",
    )
    assert [e[1] for e in calendar(client)] == ["2027-01-06", "2027-01-07"]


def test_future_dates_follow_the_completion_rules() -> None:
    today = date(2027, 1, 6)
    common = {"start": date(2027, 1, 1), "due": date(2027, 1, 1), "today": today}
    weekly = future_dates(
        "FREQ=WEEKLY", **common, last=today + timedelta(days=20), from_completion=False
    )
    assert weekly == [date(2027, 1, 8), date(2027, 1, 15), date(2027, 1, 22)]
    # "every!": counted from the day it is done, today at the earliest.
    after = future_dates(
        "FREQ=WEEKLY", **common, last=today + timedelta(days=20), from_completion=True
    )
    assert after == [date(2027, 1, 13), date(2027, 1, 20)]
    # An overdue daily task done today comes back today.
    daily = future_dates("FREQ=DAILY", **common, last=today, from_completion=False)
    assert daily == [today]


def test_limits_to_a_project_or_a_filter(client: TestClient) -> None:
    home = client.post("/api/v1/projects", json={"name": "Home"}).json()
    add(client, "Paint", due_date="2027-01-06", project_id=home["id"], priority=1)
    add(client, "Email", due_date="2027-01-06", labels=["work"])
    assert [e[0] for e in calendar(client, project_id=home["id"])] == ["Paint"]
    # Found by both parts, shown once.
    assert [e[0] for e in calendar(client, query="@work, no labels, today")] == ["Paint", "Email"]
    both = {"start": "2027-01-04", "project_id": home["id"], "query": "p1"}
    assert client.get("/api/v1/views/calendar", params=both).status_code == 422
    bad = client.get("/api/v1/views/calendar", params={"start": "2027-01-04", "query": "p1 &"})
    assert bad.status_code == 422


def test_shows_completed_tasks_on_request(client: TestClient) -> None:
    done = add(client, "Done", due_date="2027-01-06")
    client.post(f"/api/v1/tasks/{done['id']}/complete")
    assert calendar(client) == []
    assert [e[0] for e in calendar(client, include_completed=True)] == ["Done"]
    inbox = done["project_id"]
    assert len(calendar(client, include_completed=True, project_id=inbox)) == 1


def test_lists_the_tasks_to_plan(client: TestClient) -> None:
    home = client.post("/api/v1/projects", json={"name": "Home"}).json()
    add(client, "Someday")
    add(client, "Paint", due_date="2027-01-09", project_id=home["id"])
    add(client, "Planned", due_date="2027-01-06", due_time="10:00")
    done = add(client, "Done")
    client.post(f"/api/v1/tasks/{done['id']}/complete")

    def names(**params: str) -> list[str]:
        response = client.get("/api/v1/views/unscheduled", params=params)
        assert response.status_code == 200, response.text
        return [t["content"] for t in response.json()]

    assert names() == ["Paint", "Someday"]
    assert names(project_id=home["id"]) == ["Paint"]
    assert names(query="no date") == ["Someday"]


def test_shows_deadlines(client: TestClient) -> None:
    add(client, "Taxes", deadline_date="2027-01-08")
    add(client, "Report", due_date="2027-01-05", deadline_date="2027-01-07")
    add(client, "Same day", due_date="2027-01-06", deadline_date="2027-01-06")
    done = add(client, "Done", deadline_date="2027-01-08")
    client.post(f"/api/v1/tasks/{done['id']}/complete")
    body = client.get(
        "/api/v1/views/calendar", params={"start": "2027-01-04", "include_completed": True}
    ).json()
    names = {t["id"]: t["content"] for t in body["tasks"]}
    assert {(names[e["task_id"]], e["day"], e["deadline"]) for e in body["entries"]} == {
        ("Taxes", "2027-01-08", True),
        ("Report", "2027-01-07", True),
        ("Report", "2027-01-05", False),
        ("Same day", "2027-01-06", False),
    }
