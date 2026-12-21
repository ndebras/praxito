"""Automatic reminders and reminder emails: settings, and the switch of each task.

Revision ID: 0014
Revises: 0013
Create Date: 2026-12-21 23:45:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0014"
down_revision: str | None = "0013"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Plain ALTER TABLE, not batch mode: the tables are not rebuilt.
    op.add_column(
        "user_settings",
        sa.Column("auto_reminder_minutes", sa.Integer(), nullable=True, server_default="30"),
    )
    op.add_column(
        "user_settings",
        sa.Column(
            "reminder_email", sa.String(length=16), nullable=False, server_default="fallback"
        ),
    )
    op.add_column(
        "tasks", sa.Column("auto_reminder", sa.Boolean(), nullable=False, server_default="1")
    )
    op.add_column("tasks", sa.Column("auto_sent_for", sa.DateTime(), nullable=True))


def downgrade() -> None:
    op.drop_column("tasks", "auto_sent_for")
    op.drop_column("tasks", "auto_reminder")
    op.drop_column("user_settings", "reminder_email")
    op.drop_column("user_settings", "auto_reminder_minutes")
