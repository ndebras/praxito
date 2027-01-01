"""Changes made offline and received later: the rules against what was done elsewhere."""

import itertools
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session
from ulid import ULID

from praxis.domain import tasks
from praxis.models import ActivityEvent, Task


def ago(**delta: float) -> datetime:
    return datetime.now(UTC) - timedelta(**delta)


class Device:
    """A phone that was offline, and the app used elsewhere meanwhile (`web`)."""

    def __init__(self, client: TestClient) -> None:
        self.client = client
        self.name = f"device-{ULID()}"
        self.numbers = itertools.count()

    def web(self, method: str, path: str, **body: Any) -> Any:
        response = self.client.request(method, f"/api/v1/{path}", json=body or None)
        assert response.is_success, response.text
        return response.json() if response.content else None

    def add(self, content: str = "Task", **fields: Any) -> dict[str, Any]:
        return dict(self.web("POST", "tasks", content=content, **fields))

    def task(self, task_id: str) -> dict[str, Any] | None:
        response = self.client.get(f"/api/v1/tasks/{task_id}")
        return dict(response.json()) if response.is_success else None

    def change(self, kind: str, at: datetime | None = None, **fields: Any) -> dict[str, Any]:
        number = next(self.numbers)
        when = at or datetime.now(UTC)
        return {"id": f"{self.name}-{number}", "kind": kind, "at": when.isoformat(), **fields}

    def post(
        self, *changes: dict[str, Any], sent_at: datetime | None = None
    ) -> list[dict[str, Any]]:
        now = (sent_at or datetime.now(UTC)).isoformat()
        body = {"device": self.name, "sent_at": now, "changes": list(changes)}
        return list(self.web("POST", "offline/changes", **body))

    def send(self, kind: str, at: datetime | None = None, **fields: Any) -> dict[str, Any]:
        return self.post(self.change(kind, at, **fields))[0]


@pytest.fixture
def phone(client: TestClient) -> Device:
    return Device(client)


@pytest.fixture
def backdate(session: Session) -> Any:
    """Says that all that was done so far was done a day ago."""

    def move() -> None:
        for event in session.query(ActivityEvent):
            event.occurred_at -= timedelta(days=1)
        session.commit()

    return move


SHOWN = ("content", "project_id", "section_id", "parent_id", "due_date", "due_time", "labels")


def shown(task: dict[str, Any], **changes: Any) -> dict[str, Any]:
    return {key: task[key] for key in SHOWN} | changes


def test_the_last_change_of_each_field_wins(phone: Device, backdate: Any) -> None:
    task = phone.add("Old")
    backdate()
    # C1, C2: the title was changed again elsewhere, the priority was not.
    phone.web("PATCH", f"tasks/{task['id']}", content="From elsewhere")
    answer = phone.send(
        "update",
        ago(hours=2),
        task_id=task["id"],
        changes={"content": "From the phone", "priority": 1},
    )
    assert answer["notes"] == ["discarded"]
    assert answer["discarded"] == {"content": "From the phone"}
    after = phone.task(task["id"])
    assert after and (after["content"], after["priority"]) == ("From elsewhere", 1)
    # C3: the phone was the last.
    answer = phone.send("update", task_id=task["id"], changes={"content": "Last"})
    assert (answer["status"], answer["notes"]) == ("applied", [])
    after = phone.task(task["id"])
    assert after and after["content"] == "Last"


def test_sent_twice_applied_once(phone: Device) -> None:
    task = phone.add("Water", due_date="2027-01-01", recurrence_rule="FREQ=DAILY")
    new, comment = str(ULID()), str(ULID())
    changes = [
        phone.change("create", task_id=new, changes={"content": "New", "labels": ["x"]}),
        phone.change("create", task_id=str(ULID()), changes={"content": "Under", "parent_id": new}),
        phone.change("comment", task_id=new, comment_id=comment, content="Hello"),
        phone.change("complete", task_id=task["id"], occurrence="2027-01-01"),
    ]
    first = phone.post(*changes)
    assert [o["status"] for o in first] == ["applied"] * 4
    due = phone.task(task["id"])
    assert phone.post(*changes) == first
    assert phone.task(task["id"]) == due
    created = phone.task(new)
    assert created and created["comment_count"] == 1
    assert created["ref"].startswith("T-")
    assert created["subtasks"] == {"completed": 0, "total": 1}
    assert len(phone.web("GET", "views/inbox")) == 3


def test_date_and_place_are_one_field_each(phone: Device, backdate: Any) -> None:
    task = phone.add(due_date="2027-01-05", due_time="09:00")
    backdate()
    # C13: a time set offline, then the date taken off elsewhere.
    phone.web("PATCH", f"tasks/{task['id']}", due_date=None, due_time=None)
    late = shown(task, due_time="15:00")
    answer = phone.send(
        "update", ago(hours=1), task_id=task["id"], changes={"due_time": "15:00"}, task=late
    )
    assert answer["discarded"] == {"due_time": "15:00:00"}
    # The other way round: the date comes back with the time.
    answer = phone.send("update", task_id=task["id"], changes={"due_time": "15:00"}, task=late)
    assert answer["notes"] == []
    after = phone.task(task["id"])
    assert after and (after["due_date"], after["due_time"]) == ("2027-01-05", "15:00:00")


def test_a_task_deleted_elsewhere_comes_back_when_it_was_changed(phone: Device) -> None:
    task, done, commented = phone.add("Old"), phone.add("Done"), phone.add("Commented")
    for gone in (task, done, commented):
        phone.web("DELETE", f"tasks/{gone['id']}")
    # C4, even if the deletion came last.
    answer = phone.send("update", ago(hours=1), task_id=task["id"], changes={"content": "New"})
    assert (answer["notes"], answer["title"]) == (["restored"], "New")
    after = phone.task(task["id"])
    assert after and after["content"] == "New"
    # C7: completing it does not.
    assert phone.send("complete", task_id=done["id"])["status"] == "ignored"
    assert phone.task(done["id"]) is None
    answer = phone.send("comment", task_id=commented["id"], comment_id=str(ULID()), content="Hi")
    assert answer["notes"] == ["restored"]


def test_a_task_deleted_offline_but_changed_later_elsewhere_stays(
    phone: Device, backdate: Any
) -> None:
    task, other = phone.add("Old"), phone.add("Other")
    backdate()
    phone.web("PATCH", f"tasks/{task['id']}", content="Changed")
    answer = phone.send("delete", ago(hours=1), task_id=task["id"])
    assert (answer["status"], answer["notes"]) == ("ignored", ["kept"])
    assert phone.task(task["id"])
    assert phone.send("delete", ago(hours=1), task_id=other["id"])["status"] == "applied"
    assert phone.task(other["id"]) is None
    assert phone.send("restore", task_id=other["id"])["status"] == "applied"
    assert phone.task(other["id"])


def test_an_occurrence_counts_once(phone: Device) -> None:
    task = phone.add("Water", due_date=date.today().isoformat(), recurrence_rule="FREQ=DAILY")
    occurrence = task["due_date"]
    phone.web("POST", f"tasks/{task['id']}/complete")
    after = phone.task(task["id"])
    # C8: done elsewhere too.
    answer = phone.send("complete", ago(minutes=5), task_id=task["id"], occurrence=occurrence)
    assert answer["status"] == "ignored"
    assert phone.task(task["id"]) == after
    # C9, and another date given by hand elsewhere: done all the same.
    assert after
    phone.web("PATCH", f"tasks/{task['id']}", due_date="2030-01-01")
    answer = phone.send("complete", task_id=task["id"], occurrence=after["due_date"])
    assert answer["status"] == "applied"


def test_a_completion_counts_on_the_day_it_was_made(phone: Device, session: Session) -> None:
    yesterday = ago(days=1)
    task = phone.add("Done yesterday")
    every = phone.add("Water", due_date="2026-12-01", recurrence_rule="FREQ=DAILY")
    phone.web("PATCH", f"tasks/{every['id']}", recurrence_from_completion=True)
    for done in (task, every):
        answer = phone.send("complete", yesterday, task_id=done["id"], occurrence=done["due_date"])
        assert answer["status"] == "applied"
    after = phone.task(task["id"])
    assert after and datetime.fromisoformat(after["completed_at"]) == pytest.approx(
        yesterday, abs=timedelta(seconds=5)
    )
    moved = session.get_one(Task, every["id"])
    assert moved.due_date in (date.today(), date.today() + timedelta(days=1))
    days = phone.web("GET", "productivity")["days"]
    assert next(d["count"] for d in days if d["day"] == _local(yesterday)) == 2
    # The other devices hear of it all the same.
    since = ago(minutes=1).isoformat()
    sync = phone.client.get("/api/v1/sync", params={"since": since, "completed": False}).json()
    assert {"type": "task", "id": task["id"]} in sync["deleted"]


def _local(moment: datetime) -> str:
    from zoneinfo import ZoneInfo

    return moment.astimezone(ZoneInfo("Europe/Brussels")).date().isoformat()


def test_state_done_elsewhere(phone: Device, backdate: Any) -> None:
    task, back = phone.add("Old"), phone.add("Back")
    phone.web("POST", f"tasks/{back['id']}/complete")
    backdate()
    # C14: completed elsewhere, its title changed offline.
    phone.web("POST", f"tasks/{task['id']}/complete")
    phone.send("update", ago(hours=1), task_id=task["id"], changes={"content": "New"})
    after = phone.task(task["id"])
    assert after and (after["content"], after["is_completed"]) == ("New", True)
    # Reopened elsewhere since: stays open.
    phone.web("POST", f"tasks/{back['id']}/reopen")
    assert phone.send("complete", ago(hours=1), task_id=back["id"])["status"] == "ignored"
    assert phone.send("reopen", task_id=task["id"])["status"] == "applied"


def test_labels_are_added_and_removed_one_by_one(phone: Device, backdate: Any) -> None:
    task = phone.add(labels=["old", "both"])
    backdate()
    # C12. "both" is taken off on the phone, then put back elsewhere.
    phone.web("PATCH", f"tasks/{task['id']}", labels=["old"])
    phone.web("PATCH", f"tasks/{task['id']}", labels=["old", "both", "elsewhere"])
    phone.send(
        "update",
        ago(hours=1),
        task_id=task["id"],
        add_labels=["phone"],
        remove_labels=["old", "both"],
    )
    after = phone.task(task["id"])
    assert after and after["labels"] == ["both", "elsewhere", "phone"]


def test_project_and_section_gone(phone: Device) -> None:
    home = phone.web("POST", "projects", name="Home")["id"]
    section = phone.web("POST", "sections", project_id=home, name="S")["id"]
    lost = phone.web("POST", "projects", name="Lost")["id"]
    inside = phone.add("Inside", project_id=home, section_id=section, labels=["x"])
    gone = phone.add("Gone", project_id=lost, labels=["y"], due_date="2027-01-05")
    phone.web("DELETE", f"sections/{section}")
    phone.web("DELETE", f"projects/{lost}")
    inbox = next(p["id"] for p in phone.web("GET", "projects") if p["is_inbox"])
    # C15.
    answer = phone.send("update", task_id=inside["id"], changes={"content": "A"})
    assert answer["notes"] == ["no_section"]
    after = phone.task(inside["id"])
    assert after and shown(after) == shown(inside, content="A", section_id=None)
    # C10: nothing is left of the task, it is created again.
    answer = phone.send(
        "update", task_id=gone["id"], changes={"content": "B"}, task=shown(gone, content="B")
    )
    assert answer["notes"] == ["inbox", "recreated"]
    after = phone.task(gone["id"])
    assert after and shown(after) == shown(gone, content="B", project_id=inbox)
    # A task added offline in what is gone.
    new = str(ULID())
    fields = {"content": "New", "project_id": lost, "section_id": section, "parent_id": str(ULID())}
    assert phone.send("create", task_id=new, changes=fields)["notes"] == ["inbox"]
    after = phone.task(new)
    assert after and after["project_id"] == inbox
    place = {"project_id": lost, "section_id": None, "parent_id": None}
    answer = phone.send("move", task_id=inside["id"], changes=place, after_id=None)
    assert answer["notes"] == ["inbox"]


def test_order_is_after_a_task(phone: Device) -> None:
    project = phone.web("POST", "projects", name="Home")["id"]
    other = phone.web("POST", "projects", name="Other")["id"]
    a, b, c = (phone.add(name, project_id=project)["id"] for name in "abc")
    phone.add("Child", parent_id=a)

    def order() -> list[str]:
        listed = phone.web("GET", f"projects/{project}/tasks")
        return [t["content"] for t in listed if t["parent_id"] is None]

    phone.send("move", task_id=c, after_id=a)
    assert order() == ["a", "c", "b"]
    phone.send("move", task_id=b, after_id=None)
    assert order() == ["b", "a", "c"]
    phone.send("move", task_id=b, after_id=str(ULID()))
    assert order() == ["a", "c", "b"]
    place = {"project_id": other, "section_id": None, "parent_id": None}
    phone.send("move", task_id=a, changes=place, after_id=None)
    assert order() == ["c", "b"]
    assert len(phone.web("GET", f"projects/{other}/tasks")) == 2


def test_a_wrong_clock_is_corrected(phone: Device, backdate: Any) -> None:
    task = phone.add("Old")
    backdate()
    phone.web("PATCH", f"tasks/{task['id']}", content="From elsewhere")
    # The phone runs a day ahead: this was an hour ago, before the change made elsewhere.
    ahead = timedelta(days=1)
    change = phone.change(
        "update", ago(hours=1) + ahead, task_id=task["id"], changes={"content": "Mine"}
    )
    answer = phone.post(change, sent_at=datetime.now(UTC) + ahead)
    assert answer[0]["notes"] == ["discarded"]
    # Changes of the same device never beat one another, even sent apart with a worse estimate.
    other = phone.add("Other")
    phone.send("update", ago(seconds=10), task_id=other["id"], changes={"content": "First"})
    phone.send("update", ago(minutes=10), task_id=other["id"], changes={"content": "Second"})
    after = phone.task(other["id"])
    assert after and after["content"] == "Second"


def test_a_refused_change_does_not_stop_the_others(
    phone: Device, monkeypatch: pytest.MonkeyPatch
) -> None:
    task = phone.add()
    good = phone.change("update", task_id=task["id"], changes={"priority": 2})
    answers = phone.post(
        phone.change("update", task_id=task["id"], changes={"content": "  ", "priority": 1}),
        phone.change("update", task_id=str(ULID()), changes={"priority": 1}),
        phone.change("nonsense", task_id=task["id"]),
        {"kind": "update"},
        good,
    )
    assert [o["status"] for o in answers] == ["refused"] * 4 + ["applied"]
    assert answers[0]["message"] == "content must not be empty"
    after = phone.task(task["id"])
    assert after and after["priority"] == 2

    def broken(*_: Any, **__: Any) -> None:
        raise RuntimeError("bug")

    monkeypatch.setattr(tasks, "update_task", broken)
    answer = phone.send("update", task_id=task["id"], changes={"priority": 3})
    assert (answer["status"], answer["message"]) == ("refused", "server error")


def test_comments(phone: Device) -> None:
    task = phone.add()
    kept, gone = (
        phone.web("POST", f"tasks/{task['id']}/comments", content=text)["id"]
        for text in ("Kept", "Gone")
    )
    assert phone.send("edit_comment", comment_id=kept, content="New")["status"] == "applied"
    assert phone.send("delete_comment", comment_id=gone)["status"] == "applied"
    listed = phone.web("GET", f"tasks/{task['id']}/comments")
    assert [c["content"] for c in listed] == ["New"]
    assert phone.send("restore_comment", comment_id=gone)["status"] == "applied"
    # Changed later elsewhere, then deleted elsewhere.
    phone.web("PATCH", f"comments/{kept}", content="Elsewhere")
    tablet = Device(phone.client)
    answer = tablet.send("edit_comment", ago(hours=1), comment_id=kept, content="Mine")
    assert answer["discarded"] == {"comment": "Mine"}
    phone.web("DELETE", f"comments/{gone}")
    answer = phone.send("edit_comment", comment_id=gone, content="Back")
    assert answer["notes"] == ["restored"]
    assert phone.send("edit_comment", comment_id=str(ULID()), content="?")["status"] == "refused"


def test_changes_belong_to_their_owner(phone: Device) -> None:
    assert phone.client.post("/api/v1/offline/changes", json={}).status_code == 422
    phone.client.cookies.clear()
    body = {"device": phone.name, "sent_at": datetime.now(UTC).isoformat(), "changes": [{}]}
    assert phone.client.post("/api/v1/offline/changes", json=body).status_code == 401


def test_a_sentence_is_read_as_on_the_day_it_was_written(phone: Device) -> None:
    project = phone.web("POST", "projects", name="Quick home")
    sentence = {"text": "Meeting tomorrow 14:00 !30min p2"}
    change = phone.change(
        "quick_add", lines=[sentence], today="2026-12-20", changes={"project_id": project["id"]}
    )
    answer = phone.post(change)[0]
    assert (answer["status"], answer["title"], answer["notes"]) == ("applied", "Meeting", [])
    task = phone.task(answer["task_id"])
    assert task is not None
    assert (task["due_date"], task["due_time"], task["priority"]) == ("2026-12-21", "14:00:00", 2)
    assert task["project_id"] == project["id"]
    assert len(phone.web("GET", f"tasks/{task['id']}/reminders")) == 1
    assert phone.post(change)[0]["task_id"] == task["id"]
    assert len(phone.web("GET", f"projects/{project['id']}/tasks")) == 1


def test_lines_written_offline(phone: Device) -> None:
    lines = [{"text": "Trip tomorrow"}, {"text": "Book the train", "indent": 2}]
    defaults = {"due_date": "2026-12-20"}
    answer = phone.send("quick_add", lines=lines, today="2026-12-20", changes=defaults)
    parent = phone.task(answer["task_id"])
    assert parent is not None
    assert parent["due_date"] == "2026-12-21"
    child = next(t for t in phone.web("GET", "views/inbox") if t["parent_id"] == parent["id"])
    assert child["due_date"] == "2026-12-20"
    # Nothing but a date: refused, for the app to keep it.
    assert phone.send("quick_add", lines=[{"text": "tomorrow"}])["status"] == "refused"
    assert phone.send("quick_add", lines=[{"text": " "}])["status"] == "refused"


def test_a_sentence_whose_project_is_gone(phone: Device) -> None:
    home = phone.web("POST", "projects", name="Kept project")
    gone = phone.web("POST", "projects", name="Gone project")
    section = phone.web("POST", "sections", name="Gone section", project_id=home["id"])
    phone.web("DELETE", f"projects/{gone['id']}")
    phone.web("DELETE", f"sections/{section['id']}")
    there = {"project_id": gone["id"]}
    answer = phone.send("quick_add", lines=[{"text": "Lost"}], changes=there)
    assert answer["notes"] == ["inbox"]
    named = phone.send("quick_add", lines=[{"text": "Named #Kept project"}], changes=there)
    assert named["notes"] == []
    there = {"project_id": home["id"], "section_id": section["id"]}
    answer = phone.send("quick_add", lines=[{"text": "Loose"}], changes=there)
    task = phone.task(answer["task_id"])
    assert answer["notes"] == ["no_section"] and task is not None
    assert task["project_id"] == home["id"]


def test_created_online_without_getting_the_answer(phone: Device) -> None:
    """The app keeps what it sent and sends it again: nothing is there twice."""
    task = phone.add("Commented twice")
    sent: list[tuple[str, dict[str, Any], dict[str, Any]]] = [
        ("quick-add", {"text": "Sent twice"}, {"lines": [{"text": "Sent twice"}]}),
        ("quick-add/many", {"items": [{"text": "Two"}]}, {"lines": [{"text": "Two"}]}),
        (f"tasks/{task['id']}/comments", {"content": "Hi"}, {"content": "Hi"}),
    ]
    for path, body, again in sent:
        kind = "comment" if "comments" in path else "quick_add"
        ids = {"task_id": task["id"], "comment_id": str(ULID())} if kind == "comment" else {}
        change = phone.change(kind, **again, **ids)
        headers = {"X-Praxito-Id": change["id"]}
        assert phone.client.post(f"/api/v1/{path}", json=body, headers=headers).is_success
        assert phone.post(change)[0]["status"] == "applied"
    titles = [t["content"] for t in phone.web("GET", "views/inbox")]
    assert titles.count("Sent twice") == titles.count("Two") == 1
    assert len(phone.web("GET", f"tasks/{task['id']}/comments")) == 1
