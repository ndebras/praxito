from datetime import date, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def project(client: TestClient) -> str:
    return str(client.post("/api/v1/projects", json={"name": "Work"}).json()["id"])


def add(client: TestClient, content: str, project: str | None, **fields: Any) -> str:
    body = {"content": content, "project_id": project} | fields
    return str(client.post("/api/v1/tasks", json=body).json()["id"])


def test_insights(client: TestClient, project: str) -> None:
    today = date.fromisoformat(client.get("/api/v1/views/today").json()["day"])

    def day(offset: int) -> str:
        return (today + timedelta(days=offset)).isoformat()

    parent = add(client, "overdue", project, due_date=day(-1))
    add(client, "today", project, due_date=day(0), parent_id=parent)
    add(client, "deadline past", project, deadline_date=day(-9))
    add(client, "deadline soon", project, deadline_date=day(2))
    add(client, "deadline later", project, deadline_date=day(3))
    add(client, "elsewhere", None, due_date=day(-1))
    done = add(client, "done", project, due_date=day(-1))
    client.post(f"/api/v1/tasks/{done}/complete")
    trashed = add(client, "trashed", project, due_date=day(-1))
    client.delete(f"/api/v1/tasks/{trashed}")

    found = client.get(f"/api/v1/projects/{project}/insights").json()
    assert [t["content"] for t in found["at_risk"]] == ["overdue", "deadline past", "deadline soon"]
    assert (found["completed"], found["total"], found["percent"]) == (1, 6, 16)
    assert (found["this_week"], found["last_week"]) == (1, 0)


def test_an_empty_project(client: TestClient, project: str) -> None:
    found = client.get(f"/api/v1/projects/{project}/insights").json()
    assert (found["total"], found["percent"], found["at_risk"]) == (0, 0, [])
    assert client.get("/api/v1/projects/none/insights").status_code == 404
