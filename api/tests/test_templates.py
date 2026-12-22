from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

START = date(2030, 1, 7)  # a Monday


def day(offset: int) -> str:
    return (START + timedelta(days=offset)).isoformat()


@pytest.fixture
def trip(client: TestClient) -> dict[str, Any]:
    """A project with one of everything that a template keeps, and what it leaves out."""
    project = client.post(
        "/api/v1/projects", json={"name": "Trip", "color": "red", "view_style": "board"}
    ).json()
    client.patch(f"/api/v1/projects/{project['id']}", json={"description": "Notes"})
    section = client.post(
        "/api/v1/sections", json={"project_id": project["id"], "name": "Before"}
    ).json()
    old = client.post("/api/v1/sections", json={"project_id": project["id"], "name": "Old"}).json()

    def add(content: str, **fields: Any) -> dict[str, Any]:
        body = {"content": content, "project_id": project["id"], **fields}
        response = client.post("/api/v1/tasks", json=body)
        assert response.status_code == 201, response.text
        return dict(response.json())

    book = add(
        "Book",
        section_id=section["id"],
        description="**Ask** first",
        priority=1,
        labels=["phone"],
        due_date=day(0),
        due_time="09:30",
        deadline_date=day(3),
        duration_minutes=20,
        auto_reminder=False,
    )
    client.post(f"/api/v1/tasks/{book['id']}/reminders", json={"minutes_before": 15})
    client.post(
        f"/api/v1/tasks/{book['id']}/reminders",
        json={"remind_at": f"{day(-1)}T18:00:00+01:00"},
    )
    client.post(
        "/api/v1/tasks", json={"content": "Compare prices", "parent_id": book["id"]}
    ).raise_for_status()
    add(
        "Water the plants",
        due_date=day(0),
        recurrence_text="every monday",
        recurrence_rule="FREQ=WEEKLY;BYDAY=MO",
    )
    done = add("Passport")
    client.post(f"/api/v1/tasks/{done['id']}/complete")
    client.delete(f"/api/v1/tasks/{add('Dropped')['id']}")
    add("Hidden", section_id=old["id"])
    client.post(f"/api/v1/sections/{old['id']}/archive")
    return dict(project)


def save(client: TestClient, project_id: str, **fields: Any) -> dict[str, Any]:
    response = client.post("/api/v1/templates", json={"project_id": project_id, **fields})
    assert response.status_code == 201, response.text
    return dict(response.json())


def project_tasks(client: TestClient, project_id: str) -> dict[str, dict[str, Any]]:
    found = client.get(f"/api/v1/projects/{project_id}/tasks").json()
    return {t["content"]: t for t in found}


def test_save_then_use_a_template(client: TestClient, trip: dict[str, Any]) -> None:
    template = save(client, trip["id"])
    assert (template["name"], template["color"]) == ("Trip", "red")
    assert (template["task_count"], template["has_dates"]) == (3, True)

    # The template starts on a Monday; the new project starts on a Wednesday.
    response = client.post(
        f"/api/v1/templates/{template['id']}/instantiate",
        json={"name": "Rome", "start_date": "2031-03-05"},
    )
    assert response.status_code == 201, response.text
    rome = response.json()
    assert (rome["name"], rome["color"], rome["view_style"]) == ("Rome", "red", "board")
    assert rome["description"] == "Notes"
    made = project_tasks(client, rome["id"])
    assert set(made) == {"Book", "Compare prices", "Water the plants"}
    book = made["Book"]
    assert (book["due_date"], book["due_time"]) == ("2031-03-05", "09:30:00")
    assert (book["deadline_date"], book["duration_minutes"]) == ("2031-03-08", 20)
    assert (book["priority"], book["description"]) == (1, "**Ask** first")
    assert book["labels"] == ["phone"] and book["auto_reminder"] is False
    assert made["Compare prices"]["parent_id"] == book["id"]
    listed = client.get("/api/v1/sections", params={"project_id": rome["id"]}).json()
    assert [s["name"] for s in listed] == ["Before"]
    assert book["section_id"] == listed[0]["id"]
    reminders = client.get(f"/api/v1/tasks/{book['id']}/reminders").json()
    assert [r["minutes_before"] for r in reminders] == [15, None]
    moment = datetime.fromisoformat(reminders[1]["remind_at"])
    assert moment.astimezone(UTC) == datetime(2031, 3, 4, 17, 0, tzinfo=UTC)
    # Every Monday stays on a Monday.
    water = made["Water the plants"]
    assert (water["due_date"], water["recurrence_text"]) == ("2031-03-10", "every monday")


def test_completed_tasks_and_past_reminders(client: TestClient, trip: dict[str, Any]) -> None:
    template = save(client, trip["id"], name="All", include_completed=True)
    made = client.post(
        f"/api/v1/templates/{template['id']}/instantiate", json={"start_date": "2020-01-06"}
    ).json()
    assert made["name"] == "All"
    found = project_tasks(client, made["id"])
    assert found["Passport"]["is_completed"] is False
    reminders = client.get(f"/api/v1/tasks/{found['Book']['id']}/reminders").json()
    assert [r["minutes_before"] for r in reminders] == [15]


def test_start_defaults_to_today(client: TestClient) -> None:
    project = client.post("/api/v1/projects", json={"name": "Plain"}).json()
    client.post("/api/v1/tasks", json={"content": "One", "project_id": project["id"]})
    template = save(client, project["id"])
    assert template["has_dates"] is False
    made = client.post(f"/api/v1/templates/{template['id']}/instantiate", json={}).json()
    assert project_tasks(client, made["id"])["One"]["due_date"] is None


def test_replace_rename_delete(client: TestClient, trip: dict[str, Any]) -> None:
    template = save(client, trip["id"])
    url = f"/api/v1/templates/{template['id']}"
    taken = client.post("/api/v1/templates", json={"project_id": trip["id"], "name": "trip"})
    assert taken.status_code == 422
    assert taken.json()["error"]["message"] == "a template is already named 'Trip'"

    client.post("/api/v1/tasks", json={"content": "New", "project_id": trip["id"]})
    replaced = client.put(f"{url}/content", json={"project_id": trip["id"]}).json()
    assert (replaced["id"], replaced["task_count"]) == (template["id"], 4)
    assert replaced["updated_at"] > template["updated_at"]

    assert client.patch(url, json={"name": "TRIP"}).json()["name"] == "TRIP"
    assert client.patch(url, json={"name": " "}).status_code == 422
    assert [t["name"] for t in client.get("/api/v1/templates").json()] == ["TRIP"]
    events = client.get("/api/v1/activity", params={"object_type": "template"}).json()
    assert [e["action"] for e in events] == ["updated", "updated", "created"]

    assert client.delete(url).status_code == 204
    assert client.get("/api/v1/templates").json() == []
    assert client.delete(url).status_code == 404
    assert project_tasks(client, trip["id"])


def test_export_and_import(client: TestClient, trip: dict[str, Any]) -> None:
    template = save(client, trip["id"], name="Voyage d'été")
    exported = client.get(f"/api/v1/templates/{template['id']}/export")
    disposition = exported.headers["content-disposition"]
    assert disposition.startswith('attachment; filename="Voyage-d-t.json"')
    document = exported.json()
    assert (document["format"], document["version"]) == ("praxito-template", 1)
    imported = client.post("/api/v1/templates/import", json=document)
    assert imported.status_code == 201, imported.text
    assert imported.json()["name"] == "Voyage d'été (2)"
    again = client.get(f"/api/v1/templates/{imported.json()['id']}/export").json()
    assert again == {**document, "name": "Voyage d'été (2)"}
    full = client.get("/api/v1/export").json()
    assert [t["name"] for t in full["templates"]] == ["Voyage d'été", "Voyage d'été (2)"]


DEEP: dict[str, Any] = {"content": "leaf"}
for _ in range(5):
    DEEP = {"content": "branch", "subtasks": [DEEP]}


@pytest.mark.parametrize(
    ("fields", "message"),
    [
        ({"format": "other"}, "format"),
        ({"version": 2}, "version"),
        ({"name": ""}, "name"),
        ({"extra": 1}, "extra"),
        ({"tasks": [{"content": "a", "priority": 9}]}, "tasks.0.priority"),
        ({"tasks": [{"content": "a", "section": 0}]}, "a section that is not listed"),
        ({"tasks": [{"content": "a", "due_time": "09:00"}]}, "needs due_day"),
        ({"tasks": [{"content": "a", "labels": ["two words"]}]}, "tasks.0.labels.0"),
        (
            {"tasks": [{"content": "a", "due_day": 0, "due_timezone": "Mars/Base"}]},
            "unknown time zone",
        ),
        (
            {"tasks": [{"content": "a", "due_day": 0, "recurrence_rule": "FREQ=HOURLY"}]},
            "FREQ must be",
        ),
        (
            {"tasks": [{"content": "a", "due_day": 0, "reminders": [{"minutes_before": 5}]}]},
            "minutes_before needs due_time",
        ),
        ({"tasks": [{"content": "a", "reminders": [{"day": 1}]}]}, "or day and time"),
        ({"tasks": [DEEP]}, "limited to 4 levels"),
        ({"tasks": [{"content": "a"}] * 1001}, "at most 1000 tasks"),
    ],
)
def test_refused_documents(client: TestClient, fields: dict[str, Any], message: str) -> None:
    response = client.post("/api/v1/templates/import", json={"name": "T", **fields})
    assert response.status_code == 422
    error = response.json()["error"]["message"]
    assert error.startswith("not a valid template: ") and message in error
    assert client.get("/api/v1/templates").json() == []


def test_too_big_or_out_of_the_calendar(client: TestClient) -> None:
    document = {"name": "Far", "tasks": [{"content": "a", "due_day": 30}]}
    template = client.post("/api/v1/templates/import", json=document).json()
    refused = client.post(
        f"/api/v1/templates/{template['id']}/instantiate", json={"start_date": "9999-12-31"}
    )
    assert refused.status_code == 422
    assert [p["name"] for p in client.get("/api/v1/projects").json()] == ["Inbox"]


def test_a_project_too_big_is_refused(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("praxis.domain.templates.MAX_TASKS", 1)
    project = client.post("/api/v1/projects", json={"name": "Big"}).json()
    for name in ("a", "b"):
        client.post("/api/v1/tasks", json={"content": name, "project_id": project["id"]})
    refused = client.post("/api/v1/templates", json={"project_id": project["id"]})
    assert refused.status_code == 422
    assert "at most 1 tasks" in refused.json()["error"]["message"]


def test_a_task_added_afterwards_goes_last(client: TestClient) -> None:
    document = {
        "name": "Steps",
        "sections": [{"name": "Later"}],
        "tasks": [
            {"content": "one", "subtasks": [{"content": "one a"}, {"content": "one b"}]},
            {"content": "two"},
            {"content": "three", "section": 0},
            {"content": "four", "section": 0},
        ],
    }
    template = client.post("/api/v1/templates/import", json=document).json()
    project = client.post(f"/api/v1/templates/{template['id']}/instantiate", json={}).json()
    url = f"/api/v1/projects/{project['id']}/tasks"
    made = {t["content"]: t for t in client.get(url).json()}

    def add(content: str, **place: str) -> None:
        body = {"content": content, "project_id": project["id"], **place}
        client.post("/api/v1/tasks", json=body).raise_for_status()

    add("last")
    many = {"items": [{"text": "x"}, {"text": "y"}], "project_id": project["id"]}
    client.post("/api/v1/quick-add/many", json=many).raise_for_status()
    add("last later", section_id=made["four"]["section_id"])
    add("one c", parent_id=made["one"]["id"])

    lists: dict[tuple[str | None, str | None], list[str]] = {}
    for task in client.get(url).json():
        lists.setdefault((task["section_id"], task["parent_id"]), []).append(task["content"])
    assert sorted(lists.values()) == [
        ["one", "two", "last", "x", "y"],
        ["one a", "one b", "one c"],
        ["three", "four", "last later"],
    ]


def test_a_task_added_after_a_move_goes_last(client: TestClient) -> None:
    ids = [client.post("/api/v1/tasks", json={"content": name}).json()["id"] for name in ("a", "b")]
    client.post(
        f"/api/v1/tasks/{ids[0]}/move", json={"parent_id": None, "index": 1}
    ).raise_for_status()
    client.post("/api/v1/tasks", json={"content": "c"}).raise_for_status()
    inbox = client.get("/api/v1/views/inbox").json()
    assert [t["content"] for t in inbox] == ["b", "a", "c"]
