from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis.domain import projects, quick_add, sections, tasks
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.domain.users import ensure_user


def post(client: TestClient, url: str, **body: Any) -> dict[str, Any]:
    response = client.post(url, json=body)
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


@pytest.fixture
def actor(session: Session) -> Actor:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


def test_sections_order_archive_and_delete(session: Session, actor: Actor) -> None:
    home = projects.create_project(session, actor, "Home")
    kitchen = sections.create_section(session, actor, home.id, " Kitchen ", description="Food")
    garden = sections.create_section(session, actor, home.id, "Garden")
    assert (kitchen.name, kitchen.section_order, garden.section_order) == ("Kitchen", 0, 1)
    sections.move_section(session, actor, garden.id, 0)
    assert [s.name for s in sections.list_sections(session, actor, home.id)] == [
        "Garden",
        "Kitchen",
    ]
    sections.update_section(session, actor, garden.id, name="Yard")
    sections.update_section(session, actor, garden.id, name="Yard")  # no change, no event
    with pytest.raises(InvalidError, match="unknown section field"):
        sections.update_section(session, actor, garden.id, color="red")

    task = tasks.create_task(session, actor, "Mow", section_id=garden.id)
    assert task.project_id == home.id
    sub = tasks.create_task(session, actor, "Edges", parent_id=task.id)
    assert sub.section_id == garden.id

    sections.set_archived(session, actor, garden.id, True)
    assert sections.list_sections(session, actor, home.id) == [kitchen]
    assert len(sections.list_sections(session, actor, home.id, include_archived=True)) == 2
    with pytest.raises(InvalidError, match="archived"):
        tasks.create_task(session, actor, "Rake", section_id=garden.id)
    sections.set_archived(session, actor, garden.id, False)

    old = tasks.create_task(session, actor, "Old", section_id=garden.id)
    tasks.delete_task(session, actor, old.id)
    assert sections.delete_section(session, actor, garden.id) == 2
    restored = tasks.restore_task(session, actor, task.id)
    assert restored.section_id is None and restored.project_id == home.id
    assert tasks.restore_task(session, actor, old.id).section_id is None
    with pytest.raises(NotFoundError):
        sections.get_section(session, actor, garden.id)


def test_task_section_rules(session: Session, actor: Actor) -> None:
    home = projects.create_project(session, actor, "Home")
    work = projects.create_project(session, actor, "Work")
    kitchen = sections.create_section(session, actor, home.id, "Kitchen")
    meetings = sections.create_section(session, actor, work.id, "Meetings")
    with pytest.raises(InvalidError, match="another project"):
        tasks.create_task(session, actor, "x", project_id=work.id, section_id=kitchen.id)
    task = tasks.create_task(session, actor, "Cook", section_id=kitchen.id)
    child = tasks.create_task(session, actor, "Shop", parent_id=task.id)
    tasks.update_task(session, actor, task.id, section_id=meetings.id)
    assert (task.project_id, child.project_id, child.section_id) == (work.id, work.id, meetings.id)
    tasks.update_task(session, actor, task.id, project_id=home.id)
    assert task.section_id is None and child.section_id is None
    tasks.move_task(session, actor, task.id, parent_id=None, index=0, section_id=kitchen.id)
    assert task.section_id == kitchen.id
    tasks.move_task(session, actor, task.id, parent_id=None, index=0, section_id=None)
    assert task.section_id is None
    archived = projects.create_project(session, actor, "Old")
    projects.archive_project(session, actor, archived.id)
    with pytest.raises(InvalidError, match="archived"):
        sections.create_section(session, actor, archived.id, "Nope")


def test_resolve_section(session: Session, actor: Actor) -> None:
    home = projects.create_project(session, actor, "Home")
    work = projects.create_project(session, actor, "Work")
    a = sections.create_section(session, actor, home.id, "Later")
    b = sections.create_section(session, actor, work.id, "Later")
    assert sections.resolve_section(session, actor, a.id) is a
    assert sections.resolve_section(session, actor, "later", work.id) is b
    with pytest.raises(InvalidError, match="several projects"):
        sections.resolve_section(session, actor, "Later")
    with pytest.raises(NotFoundError):
        sections.resolve_section(session, actor, "Nowhere")


def test_quick_add_reads_sections(session: Session, actor: Actor) -> None:
    home = projects.create_project(session, actor, "Home")
    kitchen = sections.create_section(session, actor, home.id, "Kitchen")
    inbox = projects.get_inbox(session, actor)
    later = sections.create_section(session, actor, inbox.id, "Later")
    task = quick_add.create_task(session, actor, "Clean the oven #Home /Kitchen p2")
    assert (task.content, task.section_id, task.priority) == ("Clean the oven", kitchen.id, 2)
    task = quick_add.create_task(session, actor, "Read a book /Later")
    assert task.section_id == later.id and task.project_id == inbox.id
    # Unknown sections stay in the title.
    task = quick_add.create_task(session, actor, "Fix /Garage #Home")
    assert task.content == "Fix /Garage" and task.section_id is None
    # Adding from a section page puts the task there.
    task = quick_add.create_task(session, actor, "Buy salt", default_section_id=kitchen.id)
    assert (task.project_id, task.section_id) == (home.id, kitchen.id)


def test_sections_api(client: TestClient) -> None:
    home = post(client, "/api/v1/projects", name="Home")
    kitchen = post(client, "/api/v1/sections", project_id=home["id"], name="Kitchen")
    garden = post(client, "/api/v1/sections", project_id=home["id"], name="Garden")
    listed = client.get("/api/v1/sections", params={"project_id": home["id"]}).json()
    assert [s["name"] for s in listed] == ["Kitchen", "Garden"]
    assert post(client, f"/api/v1/sections/{garden['id']}/move", index=0)["section_order"] == 0
    renamed = client.patch(f"/api/v1/sections/{garden['id']}", json={"name": "Yard"}).json()
    assert renamed["name"] == "Yard"
    assert post(client, f"/api/v1/sections/{garden['id']}/archive")["is_archived"] is True
    assert len(client.get("/api/v1/sections").json()) == 1
    assert post(client, f"/api/v1/sections/{garden['id']}/unarchive")["is_archived"] is False

    task = post(client, "/api/v1/tasks", content="Cook", section_id=kitchen["id"])
    assert task["project_id"] == home["id"]
    for content in ("Shop", "Wash"):
        post(client, "/api/v1/tasks", content=content, parent_id=task["id"])
    child = client.get(f"/api/v1/projects/{home['id']}/tasks").json()[1]
    post(client, f"/api/v1/tasks/{child['id']}/complete")
    [parent] = client.get(f"/api/v1/projects/{home['id']}/tasks").json()[:1]
    assert parent["subtasks"] == {"completed": 1, "total": 2}
    listed = client.get(f"/api/v1/projects/{home['id']}/tasks").json()
    assert [t["parent_content"] for t in listed] == [None, "Cook"]
    assert client.get(f"/api/v1/tasks/{task['id']}").json()["subtasks"]["total"] == 2

    moved: dict[str, Any] = post(
        client, f"/api/v1/tasks/{task['id']}/move", parent_id=None, index=0, section_id=None
    )
    assert moved["section_id"] is None
    post(client, f"/api/v1/sections/{kitchen['id']}/archive")
    patched = client.patch(f"/api/v1/tasks/{task['id']}", json={"section_id": garden["id"]})
    assert patched.json()["section_id"] == garden["id"]
    post(client, f"/api/v1/sections/{garden['id']}/archive")
    assert client.get(f"/api/v1/projects/{home['id']}/tasks").json() == []
    post(client, f"/api/v1/sections/{kitchen['id']}/unarchive")

    preview = post(
        client, "/api/v1/quick-add/parse", text="Plant /Kitchen", section_id=kitchen["id"]
    )
    assert preview["section_id"] == kitchen["id"]
    created = post(client, "/api/v1/quick-add", text="Water", section_id=kitchen["id"])
    assert created["section_id"] == kitchen["id"]
    assert client.delete(f"/api/v1/sections/{kitchen['id']}").status_code == 204
    trash = client.get("/api/v1/views/trash").json()
    assert [t["content"] for t in trash] == ["Water"]


def test_deleting_a_section_keeps_its_labelled_tasks_in_the_trash(client: TestClient) -> None:
    project = client.post("/api/v1/projects", json={"name": "Home"}).json()["id"]
    section = client.post("/api/v1/sections", json={"project_id": project, "name": "Kitchen"})
    path = f"/api/v1/sections/{section.json()['id']}"
    body = {"content": "Paint", "section_id": section.json()["id"], "labels": ["weekend"]}
    task = client.post("/api/v1/tasks", json=body).json()["id"]
    assert client.delete(path).status_code == 204
    back = client.post(f"/api/v1/tasks/{task}/restore").json()
    assert (back["project_id"], back["section_id"], back["labels"]) == (project, None, ["weekend"])
