"""Full-text search of tasks (FIL-04): the only module that knows SQLite's FTS5.

`tasks_fts` indexes the title and description of every task, `comments_fts` the text of
every comment, kept up to date by triggers. They are external-content tables keyed on the
rowid. Migrations 0007 and 0011 create them; since a later batch migration that rebuilds
`tasks` or `comments` drops their triggers and may renumber rowids, `repair()` runs after
every migration (see migrations/env.py). On another database, search falls back to LIKE.
"""

import re
from typing import Any

from sqlalchemy import ColumnElement, Connection, func, literal_column, select, text
from sqlalchemy.orm import Session

from praxis.models import Task

TABLE = "tasks_fts"
COMMENTS = "comments_fts"


def _ddl(table: str, columns: list[str]) -> list[str]:
    """The index of `table`, and the triggers that keep it up to date."""
    fts = f"{table}_fts"
    names = ", ".join(columns)
    old = ", ".join(f"old.{c}" for c in columns)
    new = ", ".join(f"new.{c}" for c in columns)
    remove = f"INSERT INTO {fts}({fts}, rowid, {names}) VALUES ('delete', old.rowid, {old});"
    add = f"INSERT INTO {fts}(rowid, {names}) VALUES (new.rowid, {new});"
    return [
        f"""CREATE VIRTUAL TABLE IF NOT EXISTS {fts} USING fts5(
        {names}, content='{table}', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2')""",
        f"""CREATE TRIGGER IF NOT EXISTS {fts}_insert AFTER INSERT ON {table}
        BEGIN {add} END""",
        f"""CREATE TRIGGER IF NOT EXISTS {fts}_delete AFTER DELETE ON {table}
        BEGIN {remove} END""",
        f"""CREATE TRIGGER IF NOT EXISTS {fts}_update AFTER UPDATE OF {names} ON {table}
        BEGIN {remove} {add} END""",
    ]


_DDL = {
    TABLE: _ddl("tasks", ["content", "description"]),
    COMMENTS: _ddl("comments", ["content"]),
}


def repair(connection: Connection) -> None:
    """After a migration: puts back the triggers and rebuilds the indexes, if installed."""
    if connection.dialect.name != "sqlite":  # pragma: no cover - SQLite only for now
        return
    for table, statements in _DDL.items():
        found = connection.execute(
            text("SELECT name FROM sqlite_master WHERE name = :name"), {"name": table}
        )
        if found.first() is None:
            continue
        for statement in statements:
            connection.execute(text(statement))
        connection.execute(text(f"INSERT INTO {table}({table}) VALUES ('rebuild')"))


def include_object(
    obj: Any, name: str | None, type_: str, reflected: bool, compare_to: Any
) -> bool:
    """For Alembic: the FTS tables are not models, leave them out of comparisons."""
    return not (type_ == "table" and name is not None and name.startswith((TABLE, COMMENTS)))


_WORD = re.compile(r"\w+", re.UNICODE)


def match_query(words: str) -> str | None:
    """`words` as an FTS5 query: every word must match, as a prefix ("pay bil" → pay*
    bil*). None when there is no word at all."""
    found = _WORD.findall(words)
    return " ".join(f'"{word}"*' for word in found) or None


_REF = re.compile(r"\s*t-?(\d{1,9})\s*", re.IGNORECASE)


def _numbered(words: str) -> ColumnElement[bool] | None:
    """The task a short reference (T-42) names, when the search is nothing else."""
    found = _REF.fullmatch(words)
    return Task.number == int(found[1]) if found else None


def matches(session: Session, words: str) -> ColumnElement[bool]:
    """A condition on Task: the title and description, or one comment, hold every word; or
    the words are its short reference."""
    query = match_query(words)
    numbered = _numbered(words)
    if numbered is not None:
        return numbered | _holds(session, words, query or "")
    if query is None:
        return literal_column("1") == literal_column("1")
    return _holds(session, words, query)


def _holds(session: Session, words: str, query: str) -> ColumnElement[bool]:
    if session.get_bind().dialect.name != "sqlite":  # pragma: no cover
        pattern = f"%{words.strip().lower()}%"
        return func.lower(Task.content).like(pattern) | func.lower(Task.description).like(pattern)
    rowids = text(f"SELECT rowid FROM {TABLE} WHERE {TABLE} MATCH :fts_query").bindparams(
        fts_query=query
    )
    commented = text(
        f"SELECT comments.task_id FROM {COMMENTS} JOIN comments "
        f"ON comments.rowid = {COMMENTS}.rowid WHERE {COMMENTS} MATCH :comment_query "
        "AND comments.deleted_at IS NULL AND comments.task_id IS NOT NULL"
    ).bindparams(comment_query=query)
    return literal_column("tasks.rowid").in_(rowids.columns(literal_column("rowid"))) | Task.id.in_(
        commented.columns(literal_column("task_id"))
    )


def search_tasks(session: Session, owner_id: str, words: str, *, limit: int = 50) -> list[Task]:
    """Tasks (open or completed, not deleted): the one whose short reference it is, then
    those holding every word, best match first, then those with a comment that does."""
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
    numbered = _numbered(words)
    if numbered is not None:
        named = select(Task.id).where(
            Task.owner_id == owner_id, Task.deleted_at.is_(None), numbered
        )
        first = list(session.scalars(named))
        ids = (first + [i for i in ids if i not in first])[:limit]
    if len(ids) < limit:
        others = (
            select(Task.id)
            .where(Task.owner_id == owner_id, Task.deleted_at.is_(None), matches(session, words))
            .where(Task.id.not_in(ids))
            .order_by(Task.is_completed, Task.updated_at.desc())
        )
        ids += session.scalars(others.limit(limit - len(ids)))
    by_id = {task.id: task for task in session.scalars(select(Task).where(Task.id.in_(ids)))}
    return [by_id[i] for i in ids if i in by_id]
