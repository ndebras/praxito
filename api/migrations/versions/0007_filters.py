"""Saved filters, and the full-text search index of tasks.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-21 14:33:08.164265
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0007"
down_revision: str | None = "0006"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# A copy of praxis.search at this revision: migrations never import application code.
# migrations/env.py calls praxis.search.repair() after every migration.
FTS = [
    """CREATE VIRTUAL TABLE tasks_fts USING fts5(
        content, description, content='tasks', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2')""",
    """CREATE TRIGGER tasks_fts_insert AFTER INSERT ON tasks BEGIN
        INSERT INTO tasks_fts(rowid, content, description)
        VALUES (new.rowid, new.content, new.description);
    END""",
    """CREATE TRIGGER tasks_fts_delete AFTER DELETE ON tasks BEGIN
        INSERT INTO tasks_fts(tasks_fts, rowid, content, description)
        VALUES ('delete', old.rowid, old.content, old.description);
    END""",
    """CREATE TRIGGER tasks_fts_update AFTER UPDATE OF content, description ON tasks BEGIN
        INSERT INTO tasks_fts(tasks_fts, rowid, content, description)
        VALUES ('delete', old.rowid, old.content, old.description);
        INSERT INTO tasks_fts(rowid, content, description)
        VALUES (new.rowid, new.content, new.description);
    END""",
    "INSERT INTO tasks_fts(tasks_fts) VALUES ('rebuild')",
]


def upgrade() -> None:
    op.create_table(
        "filters",
        sa.Column("owner_id", sa.String(length=26), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("query", sa.String(length=1000), nullable=False),
        sa.Column("color", sa.String(length=32), nullable=False),
        sa.Column("item_order", sa.Integer(), nullable=False),
        sa.Column("is_favorite", sa.Boolean(), nullable=False),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"], ["users.id"], name=op.f("fk_filters_owner_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_filters")),
    )
    with op.batch_alter_table("filters", schema=None) as batch_op:
        batch_op.create_index(batch_op.f("ix_filters_owner_id"), ["owner_id"], unique=False)
    if op.get_bind().dialect.name == "sqlite":
        for statement in FTS:
            op.execute(statement)


def downgrade() -> None:
    for trigger in ("tasks_fts_insert", "tasks_fts_delete", "tasks_fts_update"):
        op.execute(f"DROP TRIGGER IF EXISTS {trigger}")
    op.execute("DROP TABLE IF EXISTS tasks_fts")
    with op.batch_alter_table("filters", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_filters_owner_id"))
    op.drop_table("filters")
