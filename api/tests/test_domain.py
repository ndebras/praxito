from datetime import date, time

import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.domain import labels, projects, tasks
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.domain.users import ensure_user
from praxis.models import ActivityEvent, Project, Task


@pytest.fixture
def actor(session: Session) -> Actor:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    return Actor(user_id=user.id, origin="web")


@pytest.fixture
def stranger(session: Session) -> Actor:
    user = ensure_user(session, github_id=2, github_login="other")
    return Actor(user_id=user.id, origin="api")


def events(session: Session, object_id: str) -> list[ActivityEvent]:
    return list(
        session.scalars(
            select(ActivityEvent)
            .where(ActivityEvent.object_id == object_id)
            .order_by(ActivityEvent.id)
        )
    )


# --- Users ----------------------------------------------------------------------


def test_first_sign_in_creates_settings_and_inbox(session: Session, actor: Actor) -> None:
    inbox = projects.get_inbox(session, actor)
    assert inbox.is_inbox and inbox.name == "Inbox"
    again = ensure_user(session, github_id=4242, github_login="octocat-renamed")
    assert again.id == actor.user_id
    assert again.github_login == "octocat-renamed"
    assert ensure_user(session, github_id=4242, github_login="octocat-renamed") is again
    assert len(projects.list_projects(session, actor)) == 1


# --- Projects -------------------------------------------------------------------


def test_projects_nest_on_three_levels(session: Session, actor: Actor) -> None:
    work = projects.create_project(session, actor, "  Work ", color="blue")
    assert work.name == "Work"
    team = projects.create_project(session, actor, "Team", parent_id=work.id)
    sprint = projects.create_project(session, actor, "Sprint", parent_id=team.id)
    with pytest.raises(InvalidError, match="3 levels") as error:
        projects.create_project(session, actor, "Too deep", parent_id=sprint.id)
    assert error.value.field == "parent_id"
    # Moving a two-level tree under a second-level project would make four levels.
    home = projects.create_project(session, actor, "Home")
    projects.create_project(session, actor, "Garden", parent_id=home.id)
    with pytest.raises(InvalidError, match="3 levels"):
        projects.update_project(session, actor, home.id, parent_id=team.id)
    projects.update_project(session, actor, home.id, parent_id=work.id)
    assert home.parent_id == work.id


def test_project_order_and_cycles(session: Session, actor: Actor) -> None:
    a = projects.create_project(session, actor, "A")
    b = projects.create_project(session, actor, "B")
    child = projects.create_project(session, actor, "Child", parent_id=a.id)
    assert (a.child_order, b.child_order, child.child_order) == (1, 2, 0)
    with pytest.raises(InvalidError, match="under itself"):
        projects.update_project(session, actor, a.id, parent_id=child.id)
    with pytest.raises(InvalidError, match="under itself"):
        projects.update_project(session, actor, a.id, parent_id=a.id)


def test_move_project(session: Session, actor: Actor) -> None:
    a, b, _, d = (projects.create_project(session, actor, name) for name in "ABCD")
    child = projects.create_project(session, actor, "Child", parent_id=a.id)
    projects.archive_project(session, actor, b.id)

    def order() -> str:
        found = projects.list_projects(session, actor, include_archived=True)
        return "".join(p.name for p in found if p.parent_id is None and not p.is_inbox)

    projects.move_project(session, actor, d.id, 0)
    assert order() == "DABC"
    # The archived project does not count in the index.
    projects.move_project(session, actor, d.id, 1)
    assert order() == "ABDC"
    projects.move_project(session, actor, a.id, 99)
    assert order() == "BDCA"
    assert child.child_order == 0

    # Under another parent, a project comes last.
    projects.update_project(session, actor, d.id, parent_id=a.id)
    assert d.child_order == 1
    projects.update_project(session, actor, d.id, parent_id=None)
    assert order() == "BCAD"

    with pytest.raises(InvalidError, match="archived"):
        projects.move_project(session, actor, b.id, 0)
    with pytest.raises(InvalidError, match="Inbox"):
        projects.move_project(session, actor, projects.get_inbox(session, actor).id, 0)


def test_inbox_rules(session: Session, actor: Actor) -> None:
    inbox = projects.get_inbox(session, actor)
    with pytest.raises(InvalidError, match="sub-projects"):
        projects.create_project(session, actor, "Under inbox", parent_id=inbox.id)
    with pytest.raises(InvalidError, match="renamed"):
        projects.update_project(session, actor, inbox.id, name="Other")
    with pytest.raises(InvalidError, match="archived"):
        projects.archive_project(session, actor, inbox.id)
    with pytest.raises(InvalidError, match="deleted"):
        projects.delete_project(session, actor, inbox.id)
    projects.update_project(session, actor, inbox.id, color="red", is_favorite=True)
    assert inbox.color == "red"


def test_project_validation(session: Session, actor: Actor) -> None:
    with pytest.raises(InvalidError, match="empty"):
        projects.create_project(session, actor, "   ")
    with pytest.raises(InvalidError, match="longer"):
        projects.create_project(session, actor, "x" * 201)
    with pytest.raises(InvalidError, match="unknown project field") as error:
        projects.create_project(session, actor, "A", owner_id="someone")
    assert error.value.expected is not None
    with pytest.raises(InvalidError, match="view style"):
        projects.create_project(session, actor, "A", view_style="kanban")


def test_projects_are_private(session: Session, actor: Actor, stranger: Actor) -> None:
    mine = projects.create_project(session, actor, "Mine")
    with pytest.raises(NotFoundError):
        projects.get_project(session, stranger, mine.id)
    with pytest.raises(NotFoundError):
        projects.get_project(session, actor, "01JUNKNOWN0000000000000000")
    assert [p.name for p in projects.list_projects(session, stranger)] == ["Inbox"]


def test_archive_restore_and_delete(session: Session, actor: Actor) -> None:
    work = projects.create_project(session, actor, "Work")
    team = projects.create_project(session, actor, "Team", parent_id=work.id)
    task = tasks.create_task(session, actor, "Plan", project_id=team.id)

    projects.archive_project(session, actor, work.id)
    assert work.is_archived and team.is_archived
    assert [p.name for p in projects.list_projects(session, actor)] == ["Inbox"]
    assert len(projects.list_projects(session, actor, include_archived=True)) == 3
    with pytest.raises(InvalidError, match="archived"):
        projects.create_project(session, actor, "New", parent_id=work.id)
    with pytest.raises(InvalidError, match="archived"):
        tasks.create_task(session, actor, "x", project_id=team.id)
    with pytest.raises(InvalidError, match="parent project first"):
        projects.unarchive_project(session, actor, team.id)

    projects.unarchive_project(session, actor, work.id)
    assert not team.is_archived
    assert [e.action for e in events(session, team.id)] == ["created", "archived", "unarchived"]

    projects.delete_project(session, actor, work.id)
    session.expunge_all()
    assert session.get(Project, team.id) is None
    assert session.get(Task, task.id) is None
    assert events(session, team.id)[-1].action == "deleted"


# --- Labels ---------------------------------------------------------------------


def test_labels(session: Session, actor: Actor) -> None:
    home = labels.create_label(session, actor, "home", color="green")
    with pytest.raises(InvalidError, match="already exists"):
        labels.create_label(session, actor, "HOME")
    with pytest.raises(InvalidError, match="no spaces"):
        labels.create_label(session, actor, "two words")
    with pytest.raises(InvalidError, match="unknown label field"):
        labels.create_label(session, actor, "x", owner_id="y")
    waiting = labels.create_label(session, actor, "waiting")
    assert waiting.item_order == home.item_order + 1
    with pytest.raises(InvalidError, match="already exists"):
        labels.update_label(session, actor, waiting.id, name="Home")
    labels.update_label(session, actor, home.id, name="Home", is_favorite=True)
    assert [label.name for label in labels.list_labels(session, actor)] == ["Home", "waiting"]
    assert labels.ensure_labels(session, actor, ["home", "new", "HOME"]) == [
        home,
        labels.find_label(session, actor, "new"),
    ]
    labels.delete_label(session, actor, home.id)
    with pytest.raises(NotFoundError):
        labels.get_label(session, actor, home.id)
    assert [e.action for e in events(session, home.id)] == ["created", "updated", "deleted"]


# --- Tasks ----------------------------------------------------------------------


def test_create_task_defaults_to_inbox(session: Session, actor: Actor) -> None:
    task = tasks.create_task(session, actor, "Pay the electricity bill", labels=["home", "money"])
    assert task.project_id == projects.get_inbox(session, actor).id
    assert task.priority == 4
    assert sorted(label.name for label in task.labels) == ["home", "money"]
    [event] = events(session, task.id)
    assert event.action == "created"
    assert event.origin == "web"
    assert event.object_type == "task"
    assert event.after is not None and event.after["labels"] == ["home", "money"]


def test_task_dates_and_recurrence(session: Session, actor: Actor) -> None:
    task = tasks.create_task(
        session,
        actor,
        "Pay the electricity bill",
        priority=2,
        due_date=date(2027, 1, 1),
        due_time=time(9, 0),
        due_timezone="Europe/Brussels",
        recurrence_text="every 1st",
        recurrence_rule="FREQ=MONTHLY;BYMONTHDAY=1",
        recurrence_from_completion=True,
    )
    assert task.recurrence_rule == "FREQ=MONTHLY;BYMONTHDAY=1"

    tasks.update_task(session, actor, task.id, due_time=None)
    assert task.due_timezone is None
    tasks.update_task(session, actor, task.id, recurrence_rule=None)
    assert task.recurrence_text is None and task.recurrence_from_completion is False
    with pytest.raises(InvalidError, match="time needs a date"):
        tasks.create_task(session, actor, "x", due_time=time(9, 0))
    with pytest.raises(InvalidError, match="first date"):
        tasks.create_task(session, actor, "x", recurrence_rule="FREQ=DAILY")

    event = events(session, task.id)[-1]
    assert event.before == {
        "recurrence_rule": "FREQ=MONTHLY;BYMONTHDAY=1",
        "recurrence_text": "every 1st",
        "recurrence_start": "2027-01-01",
        "recurrence_from_completion": True,
    }


@pytest.mark.parametrize(
    ("fields", "field"),
    [
        ({"priority": 0}, "priority"),
        ({"priority": True}, "priority"),
        ({"priority": "p1"}, "priority"),
        ({"duration_minutes": 0}, "duration_minutes"),
        ({"due_timezone": "Mars/Olympus"}, "due_timezone"),
        ({"due_date": "2027-01-01"}, "due_date"),
        ({"due_time": "09:00"}, "due_time"),
        ({"is_completed": True}, "is_completed"),
    ],
)
def test_task_validation(
    session: Session, actor: Actor, fields: dict[str, object], field: str
) -> None:
    with pytest.raises(InvalidError) as error:
        tasks.create_task(session, actor, "x", **fields)
    assert error.value.field == field


def test_subtasks(session: Session, actor: Actor) -> None:
    work = projects.create_project(session, actor, "Work")
    chain = [tasks.create_task(session, actor, "level 0", project_id=work.id)]
    for level in range(1, 5):
        chain.append(tasks.create_task(session, actor, f"level {level}", parent_id=chain[-1].id))
    assert all(task.project_id == work.id for task in chain)
    with pytest.raises(InvalidError, match="4 levels"):
        tasks.create_task(session, actor, "level 5", parent_id=chain[-1].id)
    with pytest.raises(InvalidError, match="under itself"):
        tasks.update_task(session, actor, chain[0].id, parent_id=chain[2].id)

    # Moving the root moves the whole tree; moving a sub-task away detaches it.
    tasks.update_task(session, actor, chain[0].id, project_id=None)
    inbox = projects.get_inbox(session, actor)
    assert all(task.project_id == inbox.id for task in chain)
    tasks.update_task(session, actor, chain[3].id, project_id=work.id)
    assert chain[3].parent_id is None
    assert chain[4].project_id == work.id
    tasks.update_task(session, actor, chain[1].id, parent_id=None)
    assert chain[1].parent_id is None


def test_complete_reopen_delete(session: Session, actor: Actor) -> None:
    parent = tasks.create_task(session, actor, "Trip")
    child = tasks.create_task(session, actor, "Book hotel", parent_id=parent.id)

    tasks.complete_task(session, actor, parent.id)
    assert parent.is_completed and child.is_completed
    assert parent.completed_at is not None

    tasks.reopen_task(session, actor, child.id)
    assert not child.is_completed and not parent.is_completed
    assert [e.action for e in events(session, child.id)] == ["created", "completed", "reopened"]

    tasks.delete_task(session, actor, parent.id)
    assert child.deleted_at is not None
    with pytest.raises(NotFoundError):
        tasks.get_task(session, actor, child.id)
    deleted = events(session, parent.id)[-1]
    assert deleted.action == "deleted"
    assert deleted.before is not None and deleted.before["content"] == "Trip"


def test_tasks_are_private(session: Session, actor: Actor, stranger: Actor) -> None:
    task = tasks.create_task(session, actor, "Mine")
    work = projects.create_project(session, actor, "Work")
    with pytest.raises(NotFoundError):
        tasks.update_task(session, stranger, task.id, content="Stolen")
    with pytest.raises(NotFoundError):
        tasks.create_task(session, stranger, "x", project_id=work.id)
    with pytest.raises(NotFoundError):
        tasks.create_task(session, stranger, "x", parent_id=task.id)


def test_no_event_when_nothing_changes(session: Session, actor: Actor) -> None:
    task = tasks.create_task(session, actor, "Same")
    tasks.update_task(session, actor, task.id, content="Same")
    label = labels.create_label(session, actor, "same")
    labels.update_label(session, actor, label.id, name="same")
    project = projects.create_project(session, actor, "Same")
    projects.update_project(session, actor, project.id, name="Same")
    for obj in (task, label, project):
        assert [e.action for e in events(session, obj.id)] == ["created"]


def test_concurrent_first_sign_in_takes_the_existing_account(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from praxis.domain import users

    first = ensure_user(session, github_id=77, github_login="racer")
    session.commit()
    found = [None]
    real = users._find

    def lost_the_race(session: Session, github_id: int) -> object:
        return found.pop() if found else real(session, github_id)

    monkeypatch.setattr(users, "_find", lost_the_race)
    again = ensure_user(session, github_id=77, github_login="racer2")
    assert again.id == first.id and again.github_login == "racer2"
