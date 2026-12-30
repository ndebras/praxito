from datetime import date, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from praxis.db import get_engine
from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.models import Task


def post(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    response = client.post(url, json=body)
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


def test_requires_sign_in_and_csrf(client: TestClient) -> None:
    assert (
        client.post(
            "/api/v1/tasks", json={"content": "x"}, headers={"X-CSRF-Token": ""}
        ).status_code
        == 403
    )
    anonymous = TestClient(client.app)
    assert anonymous.get("/api/v1/projects").status_code == 401


def test_projects_crud(client: TestClient) -> None:
    [inbox] = client.get("/api/v1/projects").json()
    assert inbox["is_inbox"] is True

    work = post(client, "/api/v1/projects", name="Work", color="blue")
    team = post(client, "/api/v1/projects", name="Team", parent_id=work["id"])
    assert client.get(f"/api/v1/projects/{team['id']}").json()["parent_id"] == work["id"]

    patched = client.patch(f"/api/v1/projects/{team['id']}", json={"parent_id": None, "icon": "🚀"})
    assert patched.json()["parent_id"] is None and patched.json()["icon"] == "🚀"

    error = client.patch(f"/api/v1/projects/{team['id']}", json={"name": None})
    assert error.status_code == 422
    assert error.json()["error"]["field"] == "name"
    assert (
        client.patch(f"/api/v1/projects/{inbox['id']}", json={"name": "Other"}).status_code == 422
    )
    assert client.post("/api/v1/projects", json={"name": "x", "owner_id": "y"}).status_code == 422

    assert post(client, f"/api/v1/projects/{work['id']}/archive")["is_archived"] is True
    assert len(client.get("/api/v1/projects").json()) == 2
    assert len(client.get("/api/v1/projects?include_archived=true").json()) == 3
    assert post(client, f"/api/v1/projects/{work['id']}/unarchive")["is_archived"] is False

    assert client.delete(f"/api/v1/projects/{work['id']}").status_code == 204
    missing = client.get(f"/api/v1/projects/{work['id']}")
    assert missing.status_code == 404
    assert missing.json()["error"]["field"] == "project_id"


def test_labels_crud(client: TestClient) -> None:
    home = post(client, "/api/v1/labels", name="home")
    assert client.post("/api/v1/labels", json={"name": "HOME"}).status_code == 422
    renamed = client.patch(
        f"/api/v1/labels/{home['id']}", json={"name": "house", "is_favorite": True}
    )
    assert renamed.json()["name"] == "house"
    assert [label["name"] for label in client.get("/api/v1/labels").json()] == ["house"]
    assert client.delete(f"/api/v1/labels/{home['id']}").status_code == 204
    assert client.get("/api/v1/labels").json() == []


def test_tasks_crud(client: TestClient) -> None:
    task = post(
        client,
        "/api/v1/tasks",
        content="Pay the electricity bill",
        priority=2,
        due_date="2027-01-01",
        due_time="09:00",
        due_timezone="Europe/Brussels",
        recurrence_text="every 1st",
        recurrence_rule="FREQ=MONTHLY;BYMONTHDAY=1",
        labels=["home"],
    )
    assert task["labels"] == ["home"]
    assert task["due_time"] == "09:00:00"

    patched = client.patch(
        f"/api/v1/tasks/{task['id']}",
        json={"due_time": None, "recurrence_rule": None, "labels": []},
    ).json()
    assert patched["due_time"] is None and patched["due_timezone"] is None
    assert patched["recurrence_text"] is None and patched["labels"] == []

    assert client.patch(f"/api/v1/tasks/{task['id']}", json={"priority": 5}).status_code == 422
    assert client.patch(f"/api/v1/tasks/{task['id']}", json={"labels": None}).status_code == 422
    no_date = client.patch(
        f"/api/v1/tasks/{task['id']}", json={"due_date": None, "due_time": "10:00"}
    )
    assert no_date.status_code == 422
    assert no_date.json()["error"]["field"] == "due_time"

    assert post(client, f"/api/v1/tasks/{task['id']}/complete")["is_completed"] is True
    assert post(client, f"/api/v1/tasks/{task['id']}/reopen")["is_completed"] is False
    assert client.get(f"/api/v1/tasks/{task['id']}").json()["content"] == "Pay the electricity bill"
    assert client.delete(f"/api/v1/tasks/{task['id']}").status_code == 204
    assert client.get(f"/api/v1/tasks/{task['id']}").status_code == 404


def test_move_project(client: TestClient) -> None:
    ids = [post(client, "/api/v1/projects", name=name)["id"] for name in ("A", "B", "C")]
    post(client, f"/api/v1/projects/{ids[2]}/move", index=0)
    names = [p["name"] for p in client.get("/api/v1/projects").json() if not p["is_inbox"]]
    assert names == ["C", "A", "B"]
    url = f"/api/v1/projects/{ids[0]}/move"
    assert client.post(url, json={"index": -1}).status_code == 422
    assert client.post("/api/v1/projects/missing/move", json={"index": 0}).status_code == 404


def test_inbox_and_project_views(client: TestClient) -> None:
    first = post(client, "/api/v1/tasks", content="First")
    second = post(client, "/api/v1/tasks", content="Second", child_order=-1)
    work = post(client, "/api/v1/projects", name="Work")
    post(client, "/api/v1/tasks", content="Elsewhere", project_id=work["id"])
    done = post(client, "/api/v1/tasks", content="Done")
    post(client, f"/api/v1/tasks/{done['id']}/complete")

    inbox = client.get("/api/v1/views/inbox").json()
    assert [t["id"] for t in inbox] == [second["id"], first["id"]]
    assert [t["content"] for t in client.get(f"/api/v1/projects/{work['id']}/tasks").json()] == [
        "Elsewhere"
    ]


def test_today_view_smart_sort(client: TestClient) -> None:
    day = "2027-01-04"
    post(client, "/api/v1/tasks", content="Tomorrow", due_date="2027-01-05")
    post(client, "/api/v1/tasks", content="No time p1", due_date=day, priority=1)
    post(client, "/api/v1/tasks", content="No time p4", due_date=day)
    post(client, "/api/v1/tasks", content="At 15:00", due_date=day, due_time="15:00")
    post(client, "/api/v1/tasks", content="At 09:00 p4", due_date=day, due_time="09:00")
    post(client, "/api/v1/tasks", content="At 09:00 p2", due_date=day, due_time="09:00", priority=2)
    post(client, "/api/v1/tasks", content="Overdue", due_date="2027-01-01")
    # 23:30 in New York is 05:30 the next morning in Brussels: not today.
    post(
        client,
        "/api/v1/tasks",
        content="New York evening",
        due_date=day,
        due_time="23:30",
        due_timezone="America/New_York",
    )
    # 08:00 in Tokyo on the 5th is 00:00 on the 5th in Brussels: not today either,
    # while 07:00 in Tokyo on the 5th is 23:00 on the 4th in Brussels: today.
    post(
        client,
        "/api/v1/tasks",
        content="Tokyo morning",
        due_date="2027-01-05",
        due_time="07:00",
        due_timezone="Asia/Tokyo",
    )

    view = client.get(f"/api/v1/views/today?day={day}").json()
    assert view["day"] == day
    assert [t["content"] for t in view["overdue"]] == ["Overdue"]
    assert [t["content"] for t in view["today"]] == [
        "At 09:00 p2",
        "At 09:00 p4",
        "At 15:00",
        "Tokyo morning",
        "No time p1",
        "No time p4",
    ]


def test_today_defaults_to_the_users_day(client: TestClient) -> None:
    view = client.get("/api/v1/views/today").json()
    with Session(get_engine()) as session:
        assert session.scalars(select(Task)).first() is None
        user_id = session.execute(text("SELECT id FROM users")).scalar_one()
        assert view["day"] == views.today(session, Actor(user_id, "web")).isoformat()


def test_local_due_without_zone() -> None:
    task = Task(due_date=date(2027, 1, 4), due_time=time(9, 0))
    assert views.local_due(task, ZoneInfo("Europe/Brussels")) == (date(2027, 1, 4), time(9, 0))


def test_trash_and_restore(client: TestClient) -> None:
    def make(**body: Any) -> dict[str, Any]:
        response = client.post("/api/v1/tasks", json=body)
        assert response.status_code == 201, response.text
        result: dict[str, Any] = response.json()
        return result

    parent = make(content="Move house")
    child = make(content="Book van", parent_id=parent["id"])
    grandchild = make(content="Compare prices", parent_id=child["id"])
    other = make(content="Call bank")
    assert client.get("/api/v1/views/trash").json() == []

    assert client.delete(f"/api/v1/tasks/{grandchild['id']}").status_code == 204
    assert client.delete(f"/api/v1/tasks/{parent['id']}").status_code == 204
    assert client.delete(f"/api/v1/tasks/{other['id']}").status_code == 204
    trash = client.get("/api/v1/views/trash").json()
    # Latest first; Book van went with Move house, Compare prices was deleted on its own.
    assert [t["content"] for t in trash] == ["Call bank", "Move house", "Compare prices"]
    assert all(t["deleted_at"] for t in trash)
    assert client.get(f"/api/v1/tasks/{parent['id']}").status_code == 404

    restored = client.post(f"/api/v1/tasks/{parent['id']}/restore")
    assert restored.status_code == 200 and restored.json()["deleted_at"] is None
    inbox = [t["content"] for t in client.get("/api/v1/views/inbox").json()]
    assert "Move house" in inbox and "Book van" in inbox and "Compare prices" not in inbox

    # Compare prices was deleted before its parent: it comes back under it.
    again = client.post(f"/api/v1/tasks/{grandchild['id']}/restore").json()
    assert again["parent_id"] == child["id"]
    assert client.post(f"/api/v1/tasks/{grandchild['id']}/restore").status_code == 404


def test_restore_under_a_parent_still_in_the_trash(client: TestClient) -> None:
    parent = client.post("/api/v1/tasks", json={"content": "Parent"}).json()
    child = client.post(
        "/api/v1/tasks", json={"content": "Child", "parent_id": parent["id"]}
    ).json()
    client.delete(f"/api/v1/tasks/{child['id']}")
    client.delete(f"/api/v1/tasks/{parent['id']}")
    restored = client.post(f"/api/v1/tasks/{child['id']}/restore").json()
    assert restored["parent_id"] is None


def test_move_tasks(client: TestClient) -> None:
    def make(content: str, **body: Any) -> str:
        response = client.post("/api/v1/tasks", json={"content": content, **body})
        assert response.status_code == 201, response.text
        task_id: str = response.json()["id"]
        return task_id

    def move(task_id: str, **body: Any) -> dict[str, Any]:
        response = client.post(f"/api/v1/tasks/{task_id}/move", json=body)
        assert response.status_code == 200, response.text
        result: dict[str, Any] = response.json()
        return result

    def inbox() -> list[tuple[str, str | None]]:
        """(title, parent title) in tree order: each task followed by its sub-tasks."""
        found = client.get("/api/v1/views/inbox").json()
        names = {t["id"]: t["content"] for t in found}
        result: list[tuple[str, str | None]] = []

        def visit(parent: str | None) -> None:
            for t in found:  # the view is in manual order
                if t["parent_id"] == parent:
                    result.append((t["content"], names.get(parent) if parent else None))
                    visit(t["id"])

        visit(None)
        return result

    a, b, c = make("A"), make("B"), make("C")
    move(c, parent_id=None, index=0)
    assert inbox() == [("C", None), ("A", None), ("B", None)]

    # B under A, then C under A before B.
    move(b, parent_id=a, index=0)
    move(c, parent_id=a, index=0)
    assert inbox() == [("A", None), ("C", "A"), ("B", "A")]

    # Back to the top level, at the end; an index past the end is clamped.
    move(c, parent_id=None, index=99)
    assert inbox() == [("A", None), ("B", "A"), ("C", None)]

    # To another project, with its sub-task.
    home = client.post("/api/v1/projects", json={"name": "Home"}).json()["id"]
    moved = move(a, parent_id=None, index=0, project_id=home)
    assert moved["project_id"] == home
    assert [t["content"] for t in client.get(f"/api/v1/projects/{home}/tasks").json()] == [
        "A",
        "B",
    ]
    assert inbox() == [("C", None)]

    loop = client.post(f"/api/v1/tasks/{a}/move", json={"parent_id": b, "index": 0})
    assert loop.status_code == 422
    negative = client.post(f"/api/v1/tasks/{a}/move", json={"parent_id": None, "index": -1})
    assert negative.status_code == 422


def test_reschedule_overdue_and_deadlines(client: TestClient) -> None:
    day = client.get("/api/v1/views/today").json()["day"]
    today = date.fromisoformat(day)
    late = (today - timedelta(days=3)).isoformat()
    soon = (today + timedelta(days=2)).isoformat()
    far = (today + timedelta(days=30)).isoformat()
    a = post(client, "/api/v1/tasks", content="Late", due_date=late, due_time="09:00")
    b = post(
        client, "/api/v1/tasks", content="Weekly", due_date=late, recurrence_rule="FREQ=WEEKLY"
    )
    post(client, "/api/v1/tasks", content="Today", due_date=day)
    post(client, "/api/v1/tasks", content="Due soon", deadline_date=soon)
    post(client, "/api/v1/tasks", content="Due later", deadline_date=far)
    post(client, "/api/v1/tasks", content="Missed", deadline_date=late)

    moved = post(client, "/api/v1/views/today/reschedule-overdue")
    assert sorted(t["content"] for t in moved) == ["Late", "Weekly"]
    after = client.get(f"/api/v1/tasks/{a['id']}").json()
    assert (after["due_date"], after["due_time"]) == (day, "09:00:00")
    weekly = client.get(f"/api/v1/tasks/{b['id']}").json()
    assert weekly["recurrence_rule"] == "FREQ=WEEKLY" and weekly["recurrence_start"] == late
    assert client.get("/api/v1/views/today").json()["overdue"] == []

    deadlines = client.get("/api/v1/views/deadlines").json()
    assert [t["content"] for t in deadlines] == ["Missed", "Due soon"]


def test_upcoming_and_completed_views(client: TestClient) -> None:
    day = date.fromisoformat(client.get("/api/v1/views/today").json()["day"])
    iso = [(day + timedelta(days=n)).isoformat() for n in (-1, 0, 1, 3)]
    late = post(client, "/api/v1/tasks", content="Late", due_date=iso[0])
    post(client, "/api/v1/tasks", content="Now", due_date=iso[1], priority=1)
    post(client, "/api/v1/tasks", content="Soon", due_date=iso[2])
    post(client, "/api/v1/tasks", content="Later", due_date=iso[3])
    done = post(client, "/api/v1/tasks", content="Done", due_date=iso[1])
    post(client, f"/api/v1/tasks/{done['id']}/complete")

    upcoming = client.get("/api/v1/views/upcoming", params={"days": 3}).json()
    assert [t["content"] for t in upcoming["overdue"]] == ["Late"]
    assert [(d["day"], [t["content"] for t in d["tasks"]]) for d in upcoming["days"]] == [
        (iso[1], ["Now"]),
        (iso[2], ["Soon"]),
        ((day + timedelta(days=2)).isoformat(), []),
    ]
    later = client.get("/api/v1/views/upcoming", params={"start": iso[2], "days": 7}).json()
    assert later["overdue"] == [] and later["days"][2]["tasks"][0]["content"] == "Later"

    today = client.get("/api/v1/views/today", params={"include_completed": True}).json()
    assert [t["content"] for t in today["completed"]] == ["Done"]
    assert client.get("/api/v1/views/today").json()["completed"] == []
    inbox = client.get("/api/v1/views/inbox", params={"include_completed": True}).json()
    assert {t["content"] for t in inbox} == {"Late", "Now", "Soon", "Later", "Done"}
    project = client.get(f"/api/v1/projects/{late['project_id']}/tasks").json()
    assert "Done" not in {t["content"] for t in project}


def test_date_views_bring_undated_subtasks(client: TestClient) -> None:
    day = client.get("/api/v1/views/today").json()["day"]
    trip = post(client, "/api/v1/tasks", content="Plan the trip", due_date=day)
    book = post(client, "/api/v1/tasks", content="Book flights", parent_id=trip["id"])
    post(client, "/api/v1/tasks", content="Compare prices", parent_id=book["id"])
    later = (date.fromisoformat(day) + timedelta(days=3)).isoformat()
    post(client, "/api/v1/tasks", content="Pack", parent_id=trip["id"], due_date=later)
    done = post(client, "/api/v1/tasks", content="Ask for leave", parent_id=trip["id"])
    post(client, f"/api/v1/tasks/{done['id']}/complete")

    today = client.get("/api/v1/views/today").json()["today"]
    assert [t["content"] for t in today] == ["Plan the trip", "Book flights", "Compare prices"]
    upcoming = client.get("/api/v1/views/upcoming").json()["days"]
    assert [t["content"] for t in upcoming[0]["tasks"]] == [
        "Plan the trip",
        "Book flights",
        "Compare prices",
    ]
    assert [t["content"] for t in upcoming[3]["tasks"]] == ["Pack"]
    assert upcoming[3]["tasks"][0]["parent_content"] == "Plan the trip"
