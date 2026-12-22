"""The occurrence of a recurring task that a reminder was put off for.

Revision ID: 0020
Revises: 0019
Create Date: 2026-12-22 15:05:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0020"
down_revision: str | None = "0019"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("reminders", sa.Column("occurrence", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("reminders", "occurrence")
