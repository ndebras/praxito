"""Full-text search of tasks (FIL-04): the only module that knows SQLite's FTS5.

`tasks_fts` indexes the title and description of every task, kept up to date by
triggers. It is an external-content table keyed on the tasks' rowid. Migration 0007
creates it with `install()`; since a later batch migration that rebuilds `tasks` drops
its triggers and may renumber rowids, `repair()` runs after every migration (see
migrations/env.py). On another database, search falls back to LIKE.
"""

import re
from typing import Any

from sqlalchemy import ColumnElement, Connection, func, literal_column, select, text
from sqlalchemy.orm import Session

from praxis.models import Task

TABLE = "tasks_fts"

_DDL = [
    f"""CREATE VIRTUAL TABLE IF NOT EXISTS {TABLE} USING fts5(
        content, description, content='tasks', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2')""",
    f"""CREATE TRIGGER IF NOT EXISTS tasks_fts_insert AFTER INSERT ON tasks BEGIN
        INSERT INTO {TABLE}(rowid, content, description)
        VALUES (new.rowid, new.content, new.description);
    END""",
    f"""CREATE TRIGGER IF NOT EXISTS tasks_fts_delete AFTER DELETE ON tasks BEGIN
        INSERT INTO {TABLE}({TABLE}, rowid, content, description)
        VALUES ('delete', old.rowid, old.content, old.description);
    END""",
    f"""CREATE TRIGGER IF NOT EXISTS tasks_fts_update AFTER UPDATE OF content, description
    ON tasks BEGIN
        INSERT INTO {TABLE}({TABLE}, rowid, content, description)
        VALUES ('delete', old.rowid, old.content, old.description);
        INSERT INTO {TABLE}(rowid, content, description)
        VALUES (new.rowid, new.content, new.description);
    END""",
]


def install(connection: Connection) -> None:
    """Creates the index and its triggers when missing, then rebuilds the index."""
    if connection.dialect.name != "sqlite":  # pragma: no cover - SQLite only for now
        return
    for statement in _DDL:
        connection.execute(text(statement))
    connection.execute(text(f"INSERT INTO {TABLE}({TABLE}) VALUES ('rebuild')"))


def repair(connection: Connection) -> None:
    """After a migration: puts back the triggers and rebuilds the index, if installed."""
    if connection.dialect.name != "sqlite":  # pragma: no cover
        return
    found = connection.execute(text(f"SELECT name FROM sqlite_master WHERE name = '{TABLE}'"))
    if found.first() is not None:
        install(connection)


def include_object(
    obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any
) -> bool:
    """For Alembic: the FTS tables are not models, leave them out of comparisons."""
    return not (type_ == "table" and name is not None and name.startswith(TABLE))


_WORD = re.compile(r"\w+", re.UNICODE)


def match_query(words: str) -> str | None:
    """`words` as an FTS5 query: every word must match, as a prefix ("pay bil" → pay*
    bil*). None when there is no word at all."""
    found = _WORD.findall(words)
    return " ".join(f'"{word}"*' for word in found) or None


def matches(session: Session, words: str) -> ColumnElement[bool]:
    """A condition on Task: the title or the description holds every word."""
    query = match_query(words)
    if query is None:
        return literal_column("1") == literal_column("1")
    if session.get_bind().dialect.name != "sqlite":  # pragma: no cover
        pattern = f"%{words.strip().lower()}%"
        return func.lower(Task.content).like(pattern) | func.lower(Task.description).like(pattern)
    rowids = text(f"SELECT rowid FROM {TABLE} WHERE {TABLE} MATCH :fts_query").bindparams(
        fts_query=query
    )
    return literal_column("tasks.rowid").in_(rowids.columns(literal_column("rowid")))


def search_tasks(session: Session, owner_id: str, words: str, *, limit: int = 50) -> list[Task]:
    """Tasks (open or completed, not deleted) holding every word, best match first."""
    query = match_query(words)
    if query is None:
        return []
    if session.get_bind().dialect.name != "sqlite":  # pragma: no cover
        found = select(Task).where(Task.owner_id == owner_id, matches(session, words))
        return list(session.scalars(found.limit(limit)))
    ranked = text(
        f"SELECT tasks.id FROM {TABLE} JOIN tasks ON tasks.rowid = {TABLE}.rowid "
        f"WHERE {TABLE} MATCH :q AND tasks.owner_id = :owner AND tasks.deleted_at IS NULL "
        "ORDER BY tasks.is_completed, bm25(tasks_fts, 2.0, 1.0) LIMIT :limit"
    )
    ids = [
        row[0] for row in session.execute(ranked, {"q": query, "owner": owner_id, "limit": limit})
    ]
    by_id = {task.id: task for task in session.scalars(select(Task).where(Task.id.in_(ids)))}
    return [by_id[i] for i in ids if i in by_id]
