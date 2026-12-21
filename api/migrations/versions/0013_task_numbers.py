"""Short number of each task (T-42), never given twice to a user.

Revision ID: 0013
Revises: 0012
Create Date: 2026-12-21 23:25:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Plain ALTER TABLE, not batch mode: the tables are not rebuilt.
    op.add_column(
        "users", sa.Column("last_task_number", sa.Integer(), nullable=False, server_default="0")
    )
    op.add_column("tasks", sa.Column("number", sa.Integer(), nullable=False, server_default="0"))
    op.execute(
        """UPDATE tasks SET number = ranked.number FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY owner_id ORDER BY created_at, id) AS number
            FROM tasks
        ) AS ranked WHERE ranked.id = tasks.id"""
    )
    op.execute(
        """UPDATE users SET last_task_number =
            (SELECT COALESCE(MAX(number), 0) FROM tasks WHERE tasks.owner_id = users.id)"""
    )
    op.create_index("ix_tasks_owner_number", "tasks", ["owner_id", "number"], unique=True)


def downgrade() -> None:
    op.drop_index("ix_tasks_owner_number", table_name="tasks")
    op.drop_column("tasks", "number")
    op.drop_column("users", "last_task_number")
