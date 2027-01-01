"""Changes made offline: when they were received, and which ones were.

Revision ID: 0021
Revises: 0020
Create Date: 2027-01-01 17:30:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0021"
down_revision: str | None = "0020"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "activity_events", sa.Column("recorded_at", sa.DateTime(timezone=True), nullable=True)
    )
    op.execute("UPDATE activity_events SET recorded_at = occurred_at")
    op.create_index(
        "ix_activity_events_owner_recorded", "activity_events", ["owner_id", "recorded_at"]
    )
    op.create_table(
        "offline_changes",
        sa.Column("id", sa.String(64), nullable=False),
        sa.Column("owner_id", sa.String(26), nullable=False),
        sa.Column("device", sa.String(64), nullable=False),
        sa.Column("made_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("outcome", sa.JSON(), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["users.id"],
            name=op.f("fk_offline_changes_owner_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_offline_changes")),
    )
    op.create_index(op.f("ix_offline_changes_owner_id"), "offline_changes", ["owner_id"])


def downgrade() -> None:
    op.drop_table("offline_changes")
    op.drop_index("ix_activity_events_owner_recorded", "activity_events")
    op.drop_column("activity_events", "recorded_at")
