from typing import Any

import pytest
from fastapi.testclient import TestClient

from praxis.main import create_app


@pytest.fixture
def client(database_url: str, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    client = TestClient(create_app())
    token = client.post("/auth/test-login").json()["csrf_token"]
    client.headers["X-CSRF-Token"] = token
    return client


def post(client: TestClient, url: str, expected: int = 200, **body: Any) -> dict[str, Any]:
    response = client.post(url, json=body)
    assert response.status_code == expected, response.text
    result: dict[str, Any] = response.json()
    return result


def test_parse_previews_without_creating(client: TestClient) -> None:
    work = post(client, "/api/v1/projects", 201, name="Side Project")
    post(client, "/api/v1/labels", 201, name="calls")
    preview = post(
        client,
        "/api/v1/quick-add/parse",
        text="Call Ann every! monday at 9 #side project @calls @new p2",
        today="2027-01-06",
    )
    assert preview["content"] == "Call Ann"
    assert preview["project"] == "Side Project" and preview["project_id"] == work["id"]
    assert preview["labels"] == ["calls", "new"] and preview["new_labels"] == ["new"]
    assert preview["due_date"] == "2027-01-11" and preview["due_time"] == "09:00:00"
    assert preview["recurrence_rule"] == "FREQ=WEEKLY;BYDAY=MO"
    assert preview["recurrence_from_completion"] is True
    assert preview["priority"] == 2
    assert [t["kind"] for t in preview["tokens"]] == [
        "recurrence",
        "time",
        "project",
        "label",
        "label",
        "priority",
    ]
    assert client.get("/api/v1/views/inbox").json() == []
    assert client.get(f"/api/v1/projects/{work['id']}/tasks").json() == []


def test_parse_uses_today_in_the_user_zone(client: TestClient) -> None:
    preview = post(client, "/api/v1/quick-add/parse", text="Pay rent tomorrow")
    today = client.get("/api/v1/views/today").json()["day"]
    assert preview["due_date"] > today


def test_parse_options(client: TestClient) -> None:
    text = "Read Tomorrow Never Dies"
    kept = post(client, "/api/v1/quick-add/parse", text=text, parse_dates=False)
    assert kept["content"] == text and kept["due_date"] is None
    ignored = post(client, "/api/v1/quick-add/parse", text=text, ignored=[[5, 13]])
    assert ignored["content"] == text and ignored["due_date"] is None


def test_create_task_from_a_sentence(client: TestClient) -> None:
    work = post(client, "/api/v1/projects", 201, name="Work")
    task = post(
        client,
        "/api/v1/quick-add",
        201,
        text="Weekly report every friday at 5pm for 30 min #Work @admin {Jan 29} p1",
        today="2027-01-06",
    )
    assert task["content"] == "Weekly report"
    assert task["project_id"] == work["id"]
    assert task["labels"] == ["admin"]
    assert task["due_date"] == "2027-01-08" and task["due_time"] == "17:00:00"
    assert task["due_timezone"] is None
    assert task["recurrence_text"] == "every friday"
    assert task["recurrence_rule"] == "FREQ=WEEKLY;BYDAY=FR"
    assert task["deadline_date"] == "2027-01-29"
    assert task["duration_minutes"] == 30
    assert task["priority"] == 1
    assert [label["name"] for label in client.get("/api/v1/labels").json()] == ["admin"]


def test_create_defaults_to_inbox_and_keeps_unknown_projects(client: TestClient) -> None:
    task = post(client, "/api/v1/quick-add", 201, text="Book flights #Travel")
    inbox = client.get("/api/v1/projects").json()[0]
    assert task["project_id"] == inbox["id"]
    assert task["content"] == "Book flights #Travel"
    assert task["priority"] == 4


def test_create_needs_a_title(client: TestClient) -> None:
    response = client.post("/api/v1/quick-add", json={"text": "tomorrow p1"})
    assert response.status_code == 422
    assert response.json()["error"]["field"] == "content"


def test_unknown_project_is_reported(client: TestClient) -> None:
    post(client, "/api/v1/projects", 201, name="Maison")
    known = post(client, "/api/v1/quick-add/parse", text="Laver le sol #maison")
    assert known["project"] == "Maison" and known["unknown_projects"] == []
    unknown = post(client, "/api/v1/quick-add/parse", text="Laver le sol #jardin p1 #1")
    assert unknown["content"] == "Laver le sol #jardin #1"
    assert unknown["unknown_projects"] == ["jardin", "1"]
    mail = post(client, "/api/v1/quick-add/parse", text="Write to a#b")
    assert mail["unknown_projects"] == []


def test_create_with_defaults(client: TestClient) -> None:
    home = post(client, "/api/v1/projects", 201, name="Home")
    work = post(client, "/api/v1/projects", 201, name="Work")
    defaults = {"project_id": home["id"], "due_date": "2027-01-06", "today": "2027-01-06"}
    plain = post(client, "/api/v1/quick-add", 201, text="Water plants", **defaults)
    assert plain["project_id"] == home["id"] and plain["due_date"] == "2027-01-06"
    named = post(client, "/api/v1/quick-add", 201, text="Report tomorrow #Work", **defaults)
    assert named["project_id"] == work["id"] and named["due_date"] == "2027-01-07"
    missing = client.post("/api/v1/quick-add", json={"text": "x", "project_id": "nope"})
    assert missing.status_code == 404


def test_multi_line_paste_creates_a_tree(client: TestClient) -> None:
    home = client.post("/api/v1/projects", json={"name": "Home"}).json()
    response = client.post(
        "/api/v1/quick-add/many",
        json={
            "items": [
                {"text": "Trip p1", "indent": 0},
                {"text": "Book train", "indent": 2},
                {"text": "Seat by the window", "indent": 4},
                {"text": "Pack", "indent": 2},
                {"text": "   ", "indent": 0},
                {"text": "Water plants @home", "indent": 0},
            ],
            "project_id": home["id"],
        },
    )
    assert response.status_code == 201, response.text
    created = response.json()
    names = {t["content"]: t for t in created}
    assert [t["content"] for t in created] == [
        "Trip",
        "Book train",
        "Seat by the window",
        "Pack",
        "Water plants",
    ]
    assert names["Book train"]["parent_id"] == names["Trip"]["id"]
    assert names["Seat by the window"]["parent_id"] == names["Book train"]["id"]
    assert names["Pack"]["parent_id"] == names["Trip"]["id"]
    assert names["Water plants"]["parent_id"] is None
    assert all(t["project_id"] == home["id"] for t in created)
    too_many = client.post("/api/v1/quick-add/many", json={"items": [{"text": "x"}] * 201})
    assert too_many.status_code == 422


@pytest.mark.parametrize(
    ("text", "day", "time"),
    [
        ("Dentist", "2027-01-08", "10:00:00"),
        ("Dentist 15:00", "2027-01-08", "15:00:00"),
        ("Dentist tomorrow", "2027-01-07", None),
        ("Dentist every friday", "2027-01-08", "10:00:00"),
    ],
)
def test_create_at_a_moment_of_the_calendar(
    client: TestClient, text: str, day: str, time: str | None
) -> None:
    slot = {"due_date": "2027-01-08", "due_time": "10:00", "today": "2027-01-06"}
    task = post(client, "/api/v1/quick-add", 201, text=text, **slot)
    assert (task["content"], task["due_date"], task["due_time"]) == ("Dentist", day, time)


def test_reminders_in_the_sentence(client: TestClient) -> None:
    def add(text: str, **fields: str) -> tuple[str, list[int]]:
        task = client.post("/api/v1/quick-add", json={"text": text, **fields}).json()
        found = client.get(f"/api/v1/tasks/{task['id']}/reminders").json()
        return task["content"], [r["minutes_before"] for r in found]

    assert add("Call Ann tomorrow 15:00 !1h !10min") == ("Call Ann", [60, 10])
    assert add("Call Ann tomorrow !1h") == ("Call Ann !1h", [])
    slot = {"due_date": "2027-01-07", "due_time": "09:00"}
    assert add("Call Ann !1h", **slot) == ("Call Ann", [60])
    assert add("Call Ann friday !1h", **slot) == ("Call Ann !1h", [])

    def parse(**body: str) -> list[int]:
        read = client.post("/api/v1/quick-add/parse", json={"text": "Call Ann !1h", **body})
        result: list[int] = read.json()["reminders"]
        return result

    assert parse() == []
    assert parse(due_time="15:00") == [60]
