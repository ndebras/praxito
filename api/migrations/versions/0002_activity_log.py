"""activity log

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-21 10:50:53.375852
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "activity_events",
        sa.Column("owner_id", sa.String(length=26), nullable=False),
        sa.Column("occurred_at", sa.DateTime(), nullable=False),
        sa.Column("object_type", sa.String(length=32), nullable=False),
        sa.Column("object_id", sa.String(length=26), nullable=False),
        sa.Column("action", sa.String(length=32), nullable=False),
        sa.Column("origin", sa.String(length=16), nullable=False),
        sa.Column("client", sa.String(length=200), nullable=True),
        sa.Column("before", sa.JSON(), nullable=True),
        sa.Column("after", sa.JSON(), nullable=True),
        sa.Column("id", sa.String(length=26), nullable=False),
        sa.ForeignKeyConstraint(
            ["owner_id"],
            ["users.id"],
            name=op.f("fk_activity_events_owner_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_activity_events")),
    )
    with op.batch_alter_table("activity_events", schema=None) as batch_op:
        batch_op.create_index(
            "ix_activity_events_object", ["object_type", "object_id"], unique=False
        )
        batch_op.create_index(batch_op.f("ix_activity_events_owner_id"), ["owner_id"], unique=False)
        batch_op.create_index(
            "ix_activity_events_owner_occurred", ["owner_id", "occurred_at"], unique=False
        )


def downgrade() -> None:
    with op.batch_alter_table("activity_events", schema=None) as batch_op:
        batch_op.drop_index("ix_activity_events_owner_occurred")
        batch_op.drop_index(batch_op.f("ix_activity_events_owner_id"))
        batch_op.drop_index("ix_activity_events_object")

    op.drop_table("activity_events")
