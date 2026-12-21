"""recurrence start

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-21 12:45:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("tasks") as batch:
        batch.add_column(sa.Column("recurrence_start", sa.Date(), nullable=True))
    # Existing series start at their current date.
    op.execute("UPDATE tasks SET recurrence_start = due_date WHERE recurrence_rule IS NOT NULL")


def downgrade() -> None:
    with op.batch_alter_table("tasks") as batch:
        batch.drop_column("recurrence_start")
