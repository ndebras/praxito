"""The web app computes the simple views by itself when it is offline (web/src/offline/views.ts).

This test writes what the server answers for a set of tasks in `views.fixture.json`; a test of the
web app reads it and checks that the device says the same. After a change to a view:
`PRAXIS_UPDATE_FIXTURES=1 uv run pytest tests/test_offline_views.py`, then fix `views.ts`.
"""

import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from praxis.domain import views

FIXTURE = Path(__file__).resolve().parents[2] / "web/src/offline/views.fixture.json"
NOW = datetime(2027, 1, 4, 21, 30, tzinfo=UTC)  # Monday, 22:30 in Brussels


def test_the_device_and_the_server_show_the_same(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(views, "utcnow", lambda: NOW)

    def post(path: str, **body: Any) -> dict[str, Any]:
        response = client.post(f"/api/v1/{path}", json=body)
        assert response.is_success, response.text
        return dict(response.json()) if response.content else {}

    def task(content: str, **fields: Any) -> str:
        return str(post("tasks", content=content, **fields)["id"])

    # One request each, so that their ids are in order.
    post("labels", name="phone")
    post("labels", name="Été")
    home = post("projects", name="Home")["id"]
    garden = post("projects", name="Garden", parent_id=home)["id"]
    old = post("projects", name="Old")["id"]
    first = post("sections", project_id=home, name="First")["id"]
    second = post("sections", project_id=home, name="Second")["id"]
    hidden = post("sections", project_id=home, name="Hidden")["id"]

    trip = task("Prépare the trip", project_id=home, section_id=first, due_date="2027-01-04")
    train = task("Book the train", parent_id=trip)
    task("Choose the seats", parent_id=train)
    task("Pack", parent_id=trip, due_date="2027-01-06")
    post(f"tasks/{task('Passport', parent_id=trip)}/complete")
    task("Hidden task", project_id=home, section_id=hidden)
    # The same day, every rule of the smart sort.
    task("Later", due_date="2027-01-05", due_time="15:00")
    task("Early", due_date="2027-01-05", due_time="09:00", priority=3)
    task("Urgent", due_date="2027-01-05", priority=1)
    task("With a deadline", due_date="2027-01-05", deadline_date="2027-01-08")
    task("Without", due_date="2027-01-05")
    # Another zone: the day changes once converted.
    task("Tokyo", due_date="2027-01-05", due_time="06:00", due_timezone="Asia/Tokyo")
    task("New York", due_date="2027-01-04", due_time="20:00", due_timezone="America/New_York")
    task("Late", project_id=garden, due_date="2026-12-30", labels=["phone", "Été"])
    bank = task("Call the bank", description="About the crédit", labels=["phone"])
    task("Every day", due_date="2027-01-04", recurrence_text="every day", labels=["phone"])
    last = task("Last, moved first", project_id=home, section_id=second)
    post(f"tasks/{last}/move", project_id=home, parent_id=None, index=0)
    done = task("Done", due_date="2027-01-04", labels=["phone"])
    post(f"tasks/{done}/complete")
    post(f"tasks/{bank}/comments", content="Ask for Renée")
    post(f"tasks/{bank}/comments", content="Called once")
    post(f"projects/{garden}/comments", content="On the project")
    post("filters", name="Phone", query="@phone & today")
    post(f"sections/{hidden}/archive")
    post(f"projects/{old}/archive")

    urls = [
        "projects",
        "projects?include_archived=true",
        "labels",
        "filters",
        f"sections?project_id={home}",
        f"sections?project_id={home}&include_archived=true",
        "views/inbox",
        "views/today",
        "views/upcoming",
        "views/upcoming?start=2027-01-05&days=3",
        f"projects/{home}/tasks",
        f"projects/{garden}/tasks",
        f"projects/{garden}/comments",
        f"tasks/{trip}",
        f"tasks/{bank}/comments",
        "views/filter?query=%40phone",
        "views/filter?query=%40%C3%89t%C3%A9",
    ]
    searches = ["bank", "credit", "pre tri", "renee", "t-1", "nothing like it"]

    def get(path: str) -> Any:
        response = client.get(f"/api/v1/{path}")
        assert response.is_success, (path, response.text)
        return response.json()

    sync = get("sync?completed=false")
    found = {
        "now": NOW.isoformat(),
        "me": {**get("me"), "csrf_token": ""},
        "sync": sync,
        "answers": {url: get(url) for url in urls},
        # In any order: the device does not know how relevant a task is.
        "searches": {
            words: sorted(
                t["content"]
                for t in client.get("/api/v1/search", params={"q": words}).json()
                if not t["is_completed"]
            )
            for words in searches
        },
    }
    written = json.dumps(_steady(found), ensure_ascii=False, indent=1) + "\n"
    if os.environ.get("PRAXIS_UPDATE_FIXTURES"):
        FIXTURE.write_text(written)
    assert written == FIXTURE.read_text(), "the views changed: see the top of this file"


def _steady(found: dict[str, Any]) -> Any:
    """The same file at each run: ids and instants get names in their order of creation."""
    text = json.dumps(found, ensure_ascii=False)
    sync = found["sync"]
    kinds = ("projects", "sections", "labels", "filters", "tasks", "comments")
    ids = sorted({o["id"] for kind in kinds for o in sync[kind]} | {found["me"]["id"]})
    for number, name in enumerate(ids):
        text = text.replace(name, f"ID{number:03}")
    instants = {
        o[field]
        for kind in ("tasks", "comments")
        for o in sync[kind]
        for field in ("created_at", "updated_at")
        if o.get(field)
    } | {sync["cursor"]}
    for number, name in enumerate(sorted(instants)):
        text = text.replace(name, f"2027-01-04T08:{number // 60:02}:{number % 60:02}Z")
    return json.loads(text)
