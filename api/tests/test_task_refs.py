from typing import Any

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from praxis.domain.tasks import ref_number


def add(client: TestClient, content: str, **fields: Any) -> dict[str, Any]:
    result: dict[str, Any] = client.post(
        "/api/v1/tasks", json={"content": content, **fields}
    ).json()
    return result


def test_ref_number() -> None:
    assert [ref_number(t) for t in ("T-42", " t42 ", "42", "T-", "T-4x")] == [42, 42] + [None] * 3


def test_short_references(client: TestClient) -> None:
    first, second = add(client, "Paint"), add(client, "Call Bob")
    assert (first["ref"], second["ref"]) == ("T-1", "T-2")

    # Accepted wherever a task id is.
    assert client.get("/api/v1/tasks/T-1").json()["content"] == "Paint"
    child = add(client, "Buy paint", parent_id="t-1")
    assert child["parent_id"] == first["id"]
    comment = client.post("/api/v1/tasks/T-1/comments", json={"content": "Blue"}).json()
    assert comment["task_id"] == first["id"]
    assert client.get("/api/v1/tasks/T-1/comments").json() == [comment]
    assert client.get("/api/v1/tasks/T-1/reminders").json() == []
    operations = [{"task_id": "T-3", "action": "delete"}, {"task_id": "T-1", "action": "delete"}]
    undo = client.post("/api/v1/tasks/batch", json={"operations": operations}).json()["undo"]
    assert undo == [
        {"task_id": first["id"], "action": "restore"}
        | {k: v for k, v in undo[0].items() if k not in ("task_id", "action")}
    ]
    assert client.get("/api/v1/tasks/T-1").status_code == 404
    assert client.post("/api/v1/tasks/T-1/restore").status_code == 200
    assert client.get("/api/v1/tasks/T-99").status_code == 404

    # A number is never given twice.
    client.delete("/api/v1/tasks/T-3")
    assert add(client, "Next")["ref"] == "T-4"


def test_search_by_reference(client: TestClient) -> None:
    add(client, "Paint")
    add(client, "Follow up on T-1")
    for words in ("T-1", "t1"):
        found = client.get("/api/v1/search", params={"q": words}).json()
        assert found[0]["ref"] == "T-1"
    [group] = client.get("/api/v1/views/filter", params={"query": "search: T-1"}).json()
    assert {t["ref"] for t in group["tasks"]} == {"T-1", "T-2"}


def test_existing_tasks_are_numbered(
    client: TestClient, alembic_cfg: Config, engine: Engine
) -> None:
    for name in ("a", "b", "c"):
        add(client, name)
    client.post("/api/v1/tasks/T-1/comments", json={"content": "kept"})
    command.downgrade(alembic_cfg, "0012")
    command.upgrade(alembic_cfg, "head")
    assert client.get("/api/v1/tasks/T-2").json()["content"] == "b"
    assert add(client, "d")["ref"] == "T-4"
    with engine.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM comments")).scalar() == 1
