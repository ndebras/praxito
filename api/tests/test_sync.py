"""Incremental sync (API-03): a copy fed with the changes only must stay equal to a full one."""

from collections.abc import Iterator
from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from praxis.domain import sync

KINDS = ("project", "section", "label", "filter", "task", "comment", "template")
Json = dict[str, Any]


class Copy:
    """What a client keeps, updated as docs/api.md says."""

    def __init__(self, client: TestClient, completed: bool) -> None:
        self.client, self.completed = client, completed
        self.data: dict[str, dict[str, Json]] = {kind: {} for kind in KINDS}
        self.cursor: str | None = None
        self.pull()

    def fetch(self, since: str | None) -> Json:
        params: Json = {"completed": self.completed, **({"since": since} if since else {})}
        response = self.client.get("/api/v1/sync", params=params)
        assert response.status_code == 200, response.text
        found: Json = response.json()
        return found

    def drop(self, kind: str, object_id: str) -> None:
        gone = self.data[kind].pop(object_id, None)
        data = self.data
        if kind == "project":
            for child in ("section", "task", "comment"):
                for other in [o for o in data[child].values() if o["project_id"] == object_id]:
                    self.drop(child, other["id"])
        elif kind == "task":
            for comment in [c for c in data["comment"].values() if c["task_id"] == object_id]:
                self.drop("comment", comment["id"])
        elif kind == "label" and gone:
            for task in data["task"].values():
                task["labels"] = [name for name in task["labels"] if name != gone["name"]]

    def pull(self) -> None:
        found = self.fetch(self.cursor)
        for item in found["deleted"]:
            self.drop(item["type"], item["id"])
        for kind in KINDS:
            self.data[kind].update({item["id"]: item for item in found[f"{kind}s"]})
        self.cursor = found["cursor"]

    def check(self) -> None:
        """Equal to everything the server has."""
        self.pull()
        full = self.fetch(None)
        for kind in KINDS:
            expected = {item["id"]: item for item in full[f"{kind}s"]}
            assert self.data[kind] == expected, kind


@pytest.fixture(autouse=True)
def no_overlap(monkeypatch: pytest.MonkeyPatch) -> None:
    """Otherwise the last ten seconds, the whole test, would come again every time."""
    monkeypatch.setattr(sync, "OVERLAP", timedelta(0))


@pytest.fixture(params=[True, False], ids=["everything", "open-only"])
def copy(client: TestClient, request: pytest.FixtureRequest) -> Iterator[Copy]:
    yield Copy(client, request.param)


def send(client: TestClient, method: str, path: str, **body: Any) -> Any:
    response = client.request(method, f"/api/v1/{path}", json=body or None)
    assert response.is_success, response.text
    return response.json() if response.content else None


def test_every_change_reaches_the_copy(client: TestClient, copy: Copy) -> None:
    def do(method: str, path: str, **body: Any) -> Any:
        result = send(client, method, path, **body)
        copy.check()
        return result

    def add(content: str, **fields: Any) -> str:
        return str(do("POST", "tasks", content=content, **fields)["id"])

    home = do("POST", "projects", name="Home")["id"]
    work = do("POST", "projects", name="Work")["id"]
    below = do("POST", "projects", name="Client", parent_id=work)["id"]
    do("POST", f"projects/{work}/move", index=0)
    first = do("POST", "sections", project_id=work, name="First")["id"]
    second = do("POST", "sections", project_id=work, name="Second")["id"]
    do("POST", f"sections/{second}/move", index=0)
    do("POST", "labels", name="waiting")

    trip = add("Trip", project_id=home)
    train = add("Train", parent_id=trip)
    seat = add("Seat", parent_id=train, labels=["waiting", "calls"])
    hotel = add("Hotel", project_id=home)
    bread = add("Bread", project_id=home, due_date=date.today().isoformat())
    daily = add("Plants", due_date="2026-12-01", recurrence_rule="FREQ=DAILY")
    note = do("POST", f"tasks/{seat}/comments", content="By the window")["id"]
    do("PATCH", f"comments/{note}", content="By the aisle")
    do("POST", f"projects/{work}/comments", content="About the project")

    # Sub-tasks follow, neighbours are renumbered, counters of the parents change.
    do("PATCH", f"tasks/{trip}", project_id=work)
    do("POST", f"tasks/{trip}/move", parent_id=None, index=0, section_id=first)
    do("POST", f"tasks/{bread}/move", parent_id=None, index=0)
    do("POST", f"tasks/{hotel}/move", parent_id=trip, index=0)
    do("PATCH", f"tasks/{hotel}", parent_id=None)
    do("PATCH", f"tasks/{trip}", content="Trip to Ghent")
    do("PATCH", f"tasks/{seat}", project_id=home)
    do("PATCH", f"tasks/{seat}", parent_id=train)

    do("POST", f"tasks/{trip}/complete")
    do("POST", f"tasks/{seat}/reopen")
    do("POST", f"tasks/{daily}/complete")
    do("DELETE", f"tasks/{trip}")
    do("POST", f"tasks/{trip}/restore")
    do("DELETE", f"comments/{note}")
    do("POST", f"comments/{note}/restore")
    change = {"task_id": bread, "changes": {"priority": 1}, "add_labels": ["calls"]}
    undo = do("POST", "tasks/batch", operations=[change, {"task_id": hotel, "action": "delete"}])
    do("POST", "tasks/batch", operations=undo["undo"])
    do("POST", "views/today/reschedule-overdue")
    do("POST", "quick-add", text="Call Ann tomorrow #Home @phone")
    do("POST", "quick-add/many", items=[{"text": "One"}, {"text": "Two", "indent": 2}])

    labels = {label["name"]: label["id"] for label in send(client, "GET", "labels")}
    saved = do("POST", "filters", name="Calls", query="@calls")["id"]
    do("PATCH", f"labels/{labels['calls']}", name="phone-calls")
    do("DELETE", f"labels/{labels['waiting']}")
    do("DELETE", f"filters/{saved}")

    template = do("POST", "templates", project_id=work, name="Trip")["id"]
    do("POST", f"templates/{template}/instantiate", name="Another trip")
    do("DELETE", f"templates/{template}")
    do("POST", f"sections/{first}/archive")
    do("POST", f"sections/{first}/unarchive")
    do("DELETE", f"sections/{first}")
    do("POST", f"tasks/{trip}/restore")
    do("POST", f"projects/{work}/archive")
    do("POST", f"projects/{work}/unarchive")
    do("PATCH", f"projects/{below}", parent_id=None)
    do("PATCH", f"projects/{below}", parent_id=work)
    do("DELETE", f"projects/{work}")


def test_an_open_copy_has_nothing_completed(client: TestClient) -> None:
    done = send(client, "POST", "tasks", content="Done")["id"]
    send(client, "POST", f"tasks/{done}/comments", content="Gone with it")
    copy = Copy(client, completed=False)
    send(client, "POST", f"tasks/{done}/complete")
    found = copy.fetch(copy.cursor)
    assert found["tasks"] == found["comments"] == []
    assert {"type": "task", "id": done} in found["deleted"]
    full = copy.fetch(None)
    assert full["tasks"] == full["comments"] == full["templates"] == []


def test_sub_task_counters_are_given(client: TestClient) -> None:
    parent = send(client, "POST", "tasks", content="Trip")["id"]
    child = send(client, "POST", "tasks", content="Train", parent_id=parent)["id"]
    send(client, "POST", f"tasks/{child}/complete")
    [task] = Copy(client, completed=False).data["task"].values()
    assert task["subtasks"] == {"completed": 1, "total": 1}
