from datetime import timedelta
from typing import Any

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain import comments, tasks
from praxis.domain.actor import Actor
from praxis.domain.users import ensure_user
from praxis.models import Comment


def post(client: TestClient, path: str, **body: Any) -> dict[str, Any]:
    response = client.post(f"/api/v1/{path}", json=body)
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


def test_comments_on_tasks_and_projects(client: TestClient) -> None:
    project = post(client, "projects", name="Home")
    task = post(client, "tasks", content="Paint", project_id=project["id"])
    first = post(client, f"tasks/{task['id']}/comments", content="  **Blue**, not green ")
    post(client, f"tasks/{task['id']}/comments", content="Ask Ann")
    on_project = post(client, f"projects/{project['id']}/comments", content="Budget: 500")
    assert (first["content"], first["task_id"], first["project_id"]) == (
        "**Blue**, not green",
        task["id"],
        None,
    )
    client.delete(f"/api/v1/comments/{first['id']}")
    client.post(f"/api/v1/comments/{first['id']}/restore")
    listed = client.get(f"/api/v1/tasks/{task['id']}/comments").json()
    assert listed[0]["updated_at"] == listed[0]["created_at"]  # not edited
    assert [c["content"] for c in listed] == ["**Blue**, not green", "Ask Ann"]
    assert client.get(f"/api/v1/projects/{project['id']}/comments").json() == [on_project]

    url = f"/api/v1/comments/{first['id']}"
    assert client.patch(url, json={"content": "Green"}).json()["content"] == "Green"
    assert client.patch(url, json={"content": " "}).status_code == 422
    assert client.patch(url, json={"content": "x" * 15_001}).status_code == 422
    [shown] = client.get(f"/api/v1/projects/{project['id']}/tasks").json()
    assert shown["comment_count"] == 2

    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert client.get(f"/api/v1/tasks/{task['id']}").json()["comment_count"] == 1
    edited = client.post(f"{url}/restore").json()
    assert edited["content"] == "Green" and edited["updated_at"] > edited["created_at"]
    assert client.post(f"{url}/restore").status_code == 404
    assert client.get("/api/v1/tasks/missing/comments").status_code == 404

    events = client.get("/api/v1/activity?object_type=comment").json()
    assert [e["action"] for e in events][:3] == ["restored", "deleted", "updated"]
    assert events[2]["title"] == "Green"


def test_search_reads_comments(client: TestClient) -> None:
    task = post(client, "tasks", content="Paint the kitchen")
    other = post(client, "tasks", content="Order the turquoise paint")
    comment = post(client, f"tasks/{task['id']}/comments", content="Couleur : turquoise foncé")

    def search(words: str) -> list[str]:
        return [t["id"] for t in client.get("/api/v1/search", params={"q": words}).json()]

    assert search("turquoise") == [other["id"], task["id"]]  # titles first
    assert search("fonce turq") == [task["id"]]
    [group] = client.get("/api/v1/views/filter", params={"query": "search: fonce"}).json()
    assert [t["id"] for t in group["tasks"]] == [task["id"]]
    client.patch(f"/api/v1/comments/{comment['id']}", json={"content": "Vert"})
    assert search("turquoise") == [other["id"]]
    assert search("vert") == [task["id"]]
    client.delete(f"/api/v1/comments/{comment['id']}")
    assert search("vert") == []


def test_comments_in_sync_and_export(client: TestClient) -> None:
    task = post(client, "tasks", content="Paint")
    comment = post(client, f"tasks/{task['id']}/comments", content="Blue")
    full = client.get("/api/v1/sync").json()
    assert [c["id"] for c in full["comments"]] == [comment["id"]]
    assert client.get("/api/v1/export").json()["comments"][0]["content"] == "Blue"
    client.delete(f"/api/v1/comments/{comment['id']}")
    changed = client.get("/api/v1/sync", params={"since": full["cursor"]}).json()
    assert {"type": "comment", "id": comment["id"]} in changed["deleted"]
    client.post(f"/api/v1/comments/{comment['id']}/restore")
    client.delete(f"/api/v1/tasks/{task['id']}")
    assert client.get("/api/v1/sync").json()["comments"] == []


def test_purges_old_deleted_comments(session: Session) -> None:
    user = ensure_user(session, github_id=1, github_login="a")
    actor = Actor(user_id=user.id, origin="web")
    task = tasks.create_task(session, actor, "Paint")
    for content in ("old", "recent", "kept"):
        comments.add_comment(session, actor, content, task_id=task.id)
    old, recent, _ = comments.list_comments(session, actor, task_id=task.id)
    comments.delete_comment(session, actor, old.id)
    comments.delete_comment(session, actor, recent.id)
    old.deleted_at = utcnow() - timedelta(days=31)
    assert comments.purge_deleted(session) == 1
    assert [c.content for c in session.scalars(select(Comment).order_by(Comment.id))] == [
        "recent",
        "kept",
    ]
    tasks.delete_task(session, actor, task.id)
    task.deleted_at = utcnow() - timedelta(days=31)
    tasks.purge_trash(session)
    assert session.scalars(select(Comment)).all() == []
