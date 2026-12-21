from datetime import UTC, datetime, timedelta, timezone

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from conftest import API_DIR
from sqlalchemy import Engine, inspect, select, text
from sqlalchemy.exc import IntegrityError, StatementError
from sqlalchemy.orm import Session

from praxis import search
from praxis.db import Base, get_engine, get_session, new_id
from praxis.models import PRIORITY_DEFAULT, Label, Project, Task, User, UserSettings


def make_user(session: Session, github_id: int = 1) -> User:
    user = User(github_id=github_id, github_login=f"user{github_id}")
    user.settings = UserSettings()
    session.add(user)
    session.flush()
    return user


def make_inbox(session: Session, user: User) -> Project:
    inbox = Project(owner_id=user.id, name="Inbox", is_inbox=True)
    session.add(inbox)
    session.flush()
    return inbox


# --- Migrations ---------------------------------------------------------------


def test_migrations_match_the_models(engine: Engine) -> None:
    with engine.connect() as connection:
        context = MigrationContext.configure(
            connection, opts={"include_object": search.include_object}
        )
        diff = compare_metadata(context, Base.metadata)
    assert diff == []


def test_migrations_downgrade_to_an_empty_database(
    database_url: str, engine: Engine, alembic_cfg: Config
) -> None:
    command.downgrade(alembic_cfg, "base")
    assert set(inspect(engine).get_table_names()) == {"alembic_version"}
    command.upgrade(alembic_cfg, "head")
    assert "tasks" in inspect(engine).get_table_names()


def test_migrations_form_one_chain(alembic_cfg: Config) -> None:
    """Parallel branches must not reuse a revision id or leave two heads."""
    revisions = list(ScriptDirectory.from_config(alembic_cfg).walk_revisions())
    ids = [revision.revision for revision in revisions]
    assert len(ids) == len(set(ids))
    files = sorted(p.name for p in (API_DIR / "migrations" / "versions").glob("[0-9]*.py"))
    assert len(files) == len(ids), files
    assert len(ScriptDirectory.from_config(alembic_cfg).get_heads()) == 1


def test_sqlite_pragmas(engine: Engine) -> None:
    with engine.connect() as connection:
        assert connection.execute(text("PRAGMA journal_mode")).scalar() == "wal"
        assert connection.execute(text("PRAGMA foreign_keys")).scalar() == 1


def test_session_dependency_uses_the_configured_database(database_url: str) -> None:
    assert str(get_engine().url) == database_url
    session = next(get_session())
    assert session.execute(text("SELECT 1")).scalar() == 1
    session.close()


# --- Column types and ids -----------------------------------------------------


def test_ids_are_ulids_sorted_by_creation() -> None:
    ids = [new_id() for _ in range(100)]
    assert all(len(i) == 26 for i in ids)
    assert len(set(ids)) == 100
    assert [i[:10] for i in ids] == sorted(i[:10] for i in ids)


def test_datetimes_are_stored_in_utc_and_read_back_aware(session: Session) -> None:
    user = make_user(session)
    brussels = timezone(timedelta(hours=1))
    task = Task(
        owner_id=user.id,
        project_id=make_inbox(session, user).id,
        content="Pay the bill",
        completed_at=datetime(2026, 12, 21, 11, 30, tzinfo=brussels),
    )
    session.add(task)
    session.commit()
    session.expire_all()

    loaded = session.get(Task, task.id)
    assert loaded is not None
    assert loaded.completed_at == datetime(2026, 12, 21, 10, 30, tzinfo=UTC)
    assert loaded.completed_at.tzinfo is UTC
    assert loaded.created_at.tzinfo is UTC
    raw = session.execute(text("SELECT completed_at FROM tasks")).scalar()
    assert str(raw).startswith("2026-12-21 10:30:00")


def test_naive_datetimes_are_refused(session: Session) -> None:
    user = make_user(session)
    session.add(
        Task(
            owner_id=user.id,
            project_id=make_inbox(session, user).id,
            content="x",
            completed_at=datetime(2026, 12, 21, 10, 30),
        )
    )
    with pytest.raises(StatementError, match="naive datetime"):
        session.flush()


# --- Constraints and relationships --------------------------------------------


def test_defaults(session: Session) -> None:
    user = make_user(session)
    task = Task(owner_id=user.id, project_id=make_inbox(session, user).id, content="x")
    session.add(task)
    session.flush()
    assert task.priority == PRIORITY_DEFAULT
    assert task.is_completed is False
    assert user.settings.timezone == "Europe/Brussels"


def test_one_inbox_per_user(session: Session) -> None:
    user = make_user(session)
    other = make_user(session, github_id=2)
    make_inbox(session, user)
    make_inbox(session, other)
    session.add(Project(owner_id=user.id, name="Work"))
    session.add(Project(owner_id=user.id, name="Home"))
    session.flush()
    session.add(Project(owner_id=user.id, name="Inbox 2", is_inbox=True))
    with pytest.raises(IntegrityError):
        session.flush()


@pytest.mark.parametrize(
    "fields",
    [
        {"priority": 0},
        {"priority": 5},
        {"duration_minutes": 0},
        {"due_time": datetime(2026, 1, 1, 15, 0, tzinfo=UTC).time()},
        {"recurrence_rule": "FREQ=DAILY"},
    ],
)
def test_task_check_constraints(session: Session, fields: dict[str, object]) -> None:
    user = make_user(session)
    session.add(
        Task(owner_id=user.id, project_id=make_inbox(session, user).id, content="x", **fields)
    )
    with pytest.raises(IntegrityError):
        session.flush()


def test_label_names_are_unique_per_user(session: Session) -> None:
    user = make_user(session)
    other = make_user(session, github_id=2)
    session.add_all([Label(owner_id=user.id, name="home"), Label(owner_id=other.id, name="home")])
    session.flush()
    session.add(Label(owner_id=user.id, name="home"))
    with pytest.raises(IntegrityError):
        session.flush()


def test_task_labels_and_cascades(session: Session) -> None:
    user = make_user(session)
    inbox = make_inbox(session, user)
    home = Label(owner_id=user.id, name="home")
    task = Task(owner_id=user.id, project_id=inbox.id, content="x", labels=[home])
    subtask = Task(owner_id=user.id, project_id=inbox.id, content="y")
    session.add_all([task, subtask])
    session.flush()
    subtask.parent_id = task.id
    session.commit()
    session.expire_all()

    loaded = session.get(Task, task.id)
    assert loaded is not None
    assert [label.name for label in loaded.labels] == ["home"]

    session.execute(text("DELETE FROM users"))
    session.commit()
    for model in (Task, Project, Label, UserSettings):
        assert session.scalars(select(model)).all() == []
    assert session.execute(text("SELECT count(*) FROM task_labels")).scalar() == 0
