from typing import Any

from fastapi.testclient import TestClient


def make(client: TestClient, kind: str, **body: Any) -> dict[str, Any]:
    response = client.post(f"/api/v1/{kind}", json=body)
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


def run(client: TestClient, operations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    response = client.post("/api/v1/tasks/batch", json={"operations": operations})
    assert response.status_code == 200, response.text
    undo: list[dict[str, Any]] = response.json()["undo"]
    return undo


def get(client: TestClient, *tasks: dict[str, Any]) -> list[dict[str, Any]]:
    found = [client.get(f"/api/v1/tasks/{t['id']}").json() for t in tasks]
    return [{k: v for k, v in t.items() if k != "updated_at"} for t in found]


def each(tasks: list[dict[str, Any]], **operation: Any) -> list[dict[str, Any]]:
    return [{"task_id": t["id"], **operation} for t in tasks]


def test_updates_many_tasks_and_undoes_it(client: TestClient) -> None:
    a = make(client, "tasks", content="A", labels=["home"], priority=1)
    b = make(
        client,
        "tasks",
        content="B",
        due_date="2027-01-04",
        due_time="09:00",
        recurrence_text="every monday",
        recurrence_rule="FREQ=WEEKLY;BYDAY=MO",
    )
    before = get(client, a, b)
    undo = run(
        client,
        each(
            [a, b],
            changes={"due_date": None, "due_time": None, "recurrence_rule": None, "priority": 2},
            add_labels=["phone"],
            remove_labels=["HOME"],
        ),
    )
    after = get(client, a, b)
    assert [t["labels"] for t in after] == [["phone"], ["phone"]]
    assert [t["priority"] for t in after] == [2, 2]
    assert after[1]["due_date"] is None and after[1]["recurrence_rule"] is None
    run(client, undo)
    assert get(client, a, b) == before


def test_moves_a_parent_with_its_subtasks(client: TestClient) -> None:
    home = make(client, "projects", name="Home")
    work = make(client, "projects", name="Work")
    section = make(client, "sections", project_id=home["id"], name="Later")
    parent = make(client, "tasks", content="P", section_id=section["id"])
    child = make(client, "tasks", content="C", parent_id=parent["id"])
    alone = make(client, "tasks", content="S", parent_id=parent["id"])
    before = get(client, parent, child, alone)
    # The child comes first in the request, but it stays under its parent.
    undo = run(client, each([child, parent], changes={"project_id": work["id"]}))
    moved = get(client, parent, child, alone)
    assert {t["project_id"] for t in moved} == {work["id"]}
    assert moved[1]["parent_id"] == parent["id"]
    run(client, undo)
    assert get(client, parent, child, alone) == before
    # Without its parent, a sub-task leaves it, and undo puts it back.
    undo = run(client, each([alone], changes={"project_id": work["id"]}))
    assert get(client, alone)[0]["parent_id"] is None
    run(client, undo)
    assert get(client, parent, child, alone) == before


def test_completes_deletes_and_undoes(client: TestClient) -> None:
    parent = make(client, "tasks", content="P")
    child = make(client, "tasks", content="C", parent_id=parent["id"])
    weekly = make(
        client, "tasks", content="W", due_date="2099-01-05", recurrence_rule="FREQ=WEEKLY"
    )
    everything = [weekly, child, parent]
    before = get(client, *everything)

    undo = run(client, each(everything, action="complete"))
    after = get(client, *everything)
    assert [t["is_completed"] for t in after] == [False, True, True]
    assert after[0]["due_date"] == "2099-01-12"
    redo = run(client, undo)
    assert get(client, *everything) == before
    undo = run(client, redo)
    assert get(client, child, parent)[1]["is_completed"] is True
    run(client, undo)

    undo = run(client, each(everything, action="delete"))
    assert client.get(f"/api/v1/tasks/{child['id']}").status_code == 404
    assert [o["action"] for o in undo] == ["restore", "restore"]
    run(client, undo)
    assert get(client, *everything) == before


def test_changes_nothing_when_one_task_fails(client: TestClient) -> None:
    task = make(client, "tasks", content="A")
    operations = [
        {"task_id": task["id"], "changes": {"priority": 1}},
        {"task_id": "missing", "changes": {"priority": 1}},
    ]
    response = client.post("/api/v1/tasks/batch", json={"operations": operations})
    assert response.status_code == 404
    assert get(client, task)[0]["priority"] == 4
    assert client.post("/api/v1/tasks/batch", json={"operations": []}).status_code == 422


def test_complete_and_reset_can_be_undone(client: TestClient) -> None:
    fields = {"due_date": "2027-01-04", "recurrence_rule": "FREQ=WEEKLY"}
    parent = client.post("/api/v1/tasks", json={"content": "Clean", **fields}).json()
    children = [
        client.post("/api/v1/tasks", json={"content": name, "parent_id": parent["id"]}).json()
        for name in ("Floor", "Windows")
    ]
    client.post(f"/api/v1/tasks/{children[0]['id']}/complete")

    def state() -> list[object]:
        shown = [client.get(f"/api/v1/tasks/{t['id']}").json() for t in (parent, *children)]
        return [shown[0]["due_date"], *(t["is_completed"] for t in shown)]

    before = state()
    assert before == ["2027-01-04", False, True, False]
    operation = {"task_id": parent["id"], "action": "complete_and_reset"}
    undo = client.post("/api/v1/tasks/batch", json={"operations": [operation]}).json()["undo"]
    assert state() == ["2027-01-11", False, False, False]
    client.post("/api/v1/tasks/batch", json={"operations": undo})
    assert state() == before
