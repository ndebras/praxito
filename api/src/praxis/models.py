"""SQLAlchemy models (specification, section 4).

Business rules (depth limits, the Inbox, recurrences) live in the domain layer; the
models only hold what the database itself can enforce. Every user-owned row carries
`owner_id` so that Praxito can become multi-user later without a data migration.
"""

from datetime import date, datetime, time
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Column,
    Connection,
    Date,
    ForeignKey,
    Index,
    Integer,
    String,
    Table,
    Text,
    Time,
    UniqueConstraint,
    event,
    text,
    update,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from praxis.db import ID_LENGTH, Base, IdMixin, TimestampMixin, UTCDateTime, utcnow

DEFAULT_TIMEZONE = "Europe/Brussels"
# P1 is the most urgent, P4 (the default) means "no priority", as in Todoist.
PRIORITY_HIGHEST = 1
PRIORITY_DEFAULT = 4


def owner_fk() -> Mapped[str]:
    return mapped_column(String(ID_LENGTH), ForeignKey("users.id", ondelete="CASCADE"), index=True)


class User(IdMixin, TimestampMixin, Base):
    """An account, identified by its GitHub user id (the login can change)."""

    __tablename__ = "users"

    github_id: Mapped[int] = mapped_column(Integer, unique=True)
    github_login: Mapped[str] = mapped_column(String(100))
    # Number of the user's latest task; only grows, so that no number is given twice.
    last_task_number: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

    settings: Mapped["UserSettings"] = relationship(
        back_populates="user", cascade="all, delete-orphan"
    )


class UserSettings(Base):
    __tablename__ = "user_settings"

    user_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    timezone: Mapped[str] = mapped_column(String(64), default=DEFAULT_TIMEZONE)
    # Interface language; quick add understands French and English whatever it is.
    language: Mapped[str] = mapped_column(String(8), default="en")
    # Reminder before every task with a time, in minutes; None: no automatic reminder.
    auto_reminder_minutes: Mapped[int | None] = mapped_column(
        Integer, default=30, server_default="30"
    )
    # When reminders also go by email: never, fallback (no notification went out), always.
    reminder_email: Mapped[str] = mapped_column(
        String(16), default="fallback", server_default="fallback"
    )

    user: Mapped[User] = relationship(back_populates="settings")


class Project(IdMixin, TimestampMixin, Base):
    __tablename__ = "projects"
    __table_args__ = (
        # One Inbox per user: a partial unique index, portable to PostgreSQL.
        Index(
            "uq_projects_owner_inbox",
            "owner_id",
            unique=True,
            sqlite_where=text("is_inbox"),
            postgresql_where=text("is_inbox"),
        ),
    )

    owner_id: Mapped[str] = owner_fk()
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    color: Mapped[str] = mapped_column(String(32), default="grey")
    icon: Mapped[str | None] = mapped_column(String(64))
    parent_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    child_order: Mapped[int] = mapped_column(Integer, default=0)
    is_inbox: Mapped[bool] = mapped_column(Boolean, default=False)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)
    view_style: Mapped[str] = mapped_column(String(16), default="list")


class Section(IdMixin, TimestampMixin, Base):
    """A section inside a project (ORG-03); its tasks go with it when it is deleted."""

    __tablename__ = "sections"

    owner_id: Mapped[str] = owner_fk()
    project_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text, default="")
    section_order: Mapped[int] = mapped_column(Integer, default=0)
    is_archived: Mapped[bool] = mapped_column(Boolean, default=False)


task_labels = Table(
    "task_labels",
    Base.metadata,
    Column(
        "task_id", String(ID_LENGTH), ForeignKey("tasks.id", ondelete="CASCADE"), primary_key=True
    ),
    Column(
        "label_id",
        String(ID_LENGTH),
        ForeignKey("labels.id", ondelete="CASCADE"),
        primary_key=True,
        index=True,
    ),
)


class Label(IdMixin, TimestampMixin, Base):
    __tablename__ = "labels"
    __table_args__ = (UniqueConstraint("owner_id", "name"),)

    owner_id: Mapped[str] = owner_fk()
    name: Mapped[str] = mapped_column(String(100))
    color: Mapped[str] = mapped_column(String(32), default="grey")
    item_order: Mapped[int] = mapped_column(Integer, default=0)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False)


class Filter(IdMixin, TimestampMixin, Base):
    """A saved filter (FIL-02): a query of the filter language, checked when saved."""

    __tablename__ = "filters"

    owner_id: Mapped[str] = owner_fk()
    name: Mapped[str] = mapped_column(String(200))
    query: Mapped[str] = mapped_column(String(1000))
    color: Mapped[str] = mapped_column(String(32), default="grey")
    item_order: Mapped[int] = mapped_column(Integer, default=0)
    is_favorite: Mapped[bool] = mapped_column(Boolean, default=False)


class Template(IdMixin, TimestampMixin, Base):
    """A project template (ORG-09); see `praxis.domain.templates` for its content."""

    __tablename__ = "templates"

    owner_id: Mapped[str] = owner_fk()
    name: Mapped[str] = mapped_column(String(200))
    content: Mapped[dict[str, Any]] = mapped_column(JSON)


class Task(IdMixin, TimestampMixin, Base):
    """A task. Its date is split into a day and an optional time of day.

    With a time, `due_timezone` set means a fixed time (an instant in that zone);
    `due_timezone` null means a floating time that follows the device's zone.
    """

    __tablename__ = "tasks"
    __table_args__ = (
        CheckConstraint("priority BETWEEN 1 AND 4", name="priority_range"),
        CheckConstraint("duration_minutes IS NULL OR duration_minutes > 0", name="duration"),
        CheckConstraint("due_time IS NULL OR due_date IS NOT NULL", name="time_needs_date"),
        CheckConstraint(
            "recurrence_rule IS NULL OR due_date IS NOT NULL", name="recurrence_needs_date"
        ),
        Index("ix_tasks_owner_due_date", "owner_id", "due_date"),
        Index("ix_tasks_owner_number", "owner_id", "number", unique=True),
    )

    owner_id: Mapped[str] = owner_fk()
    # The user's short name for the task, shown as T-42; given by `_number_task`.
    number: Mapped[int] = mapped_column(Integer, server_default="0")
    project_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    section_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("sections.id", ondelete="CASCADE"), index=True
    )
    parent_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    content: Mapped[str] = mapped_column(String(1000))
    description: Mapped[str] = mapped_column(Text, default="")
    child_order: Mapped[int] = mapped_column(Integer, default=0)
    priority: Mapped[int] = mapped_column(Integer, default=PRIORITY_DEFAULT)

    due_date: Mapped[date | None] = mapped_column(Date)
    due_time: Mapped[time | None] = mapped_column(Time)
    due_timezone: Mapped[str | None] = mapped_column(String(64))

    # Recurrence (spec: Récurrence entity, kept 1:1 on the task). The text typed by
    # the user is kept for display. The series is anchored at recurrence_start, the
    # due date when the rule was set, so that a monthly series on the 31st comes back
    # to the 31st after a short month; due_date is the current occurrence.
    recurrence_text: Mapped[str | None] = mapped_column(String(200))
    recurrence_rule: Mapped[str | None] = mapped_column(String(500))
    recurrence_start: Mapped[date | None] = mapped_column(Date)
    recurrence_from_completion: Mapped[bool] = mapped_column(Boolean, default=False)
    recurrence_until: Mapped[date | None] = mapped_column(Date)

    deadline_date: Mapped[date | None] = mapped_column(Date)
    duration_minutes: Mapped[int | None] = mapped_column(Integer)

    # Whether the automatic reminder of the settings applies to this task, and the moment
    # it last went off for.
    auto_reminder: Mapped[bool] = mapped_column(Boolean, default=True, server_default="1")
    auto_sent_for: Mapped[datetime | None] = mapped_column(UTCDateTime)

    is_completed: Mapped[bool] = mapped_column(Boolean, default=False)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    # Soft delete: deleted tasks stay in the trash for 30 days.
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    labels: Mapped[list[Label]] = relationship(secondary=task_labels, lazy="selectin")

    @property
    def ref(self) -> str:
        return f"T-{self.number}"


@event.listens_for(Task, "before_insert")
def _number_task(_mapper: Any, connection: Connection, task: Task) -> None:
    task.number = connection.execute(
        update(User)
        .where(User.id == task.owner_id)
        .values(last_task_number=User.last_task_number + 1, updated_at=User.updated_at)
        .returning(User.last_task_number)
    ).scalar_one()


class Comment(IdMixin, TimestampMixin, Base):
    """A comment in Markdown, on a task or on a project (ORG-08)."""

    __tablename__ = "comments"
    __table_args__ = (
        CheckConstraint("(task_id IS NULL) != (project_id IS NULL)", name="one_target"),
    )

    owner_id: Mapped[str] = owner_fk()
    task_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    project_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    content: Mapped[str] = mapped_column(Text)
    # Kept 30 days after its deletion, as tasks in the trash.
    deleted_at: Mapped[datetime | None] = mapped_column(UTCDateTime)

    attachments: Mapped[list["Attachment"]] = relationship(
        lazy="selectin", order_by="Attachment.id", passive_deletes=True
    )


class Attachment(IdMixin, TimestampMixin, Base):
    """A file of a comment (ORG-09); its content is in the attachments folder, under its id."""

    __tablename__ = "attachments"

    owner_id: Mapped[str] = owner_fk()
    # None: just uploaded, or removed from its comment; deleted after a day.
    comment_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("comments.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(255))
    mime_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)


class ActivityEvent(IdMixin, Base):
    """Append-only activity log (SUI-01): every change, with its origin.

    `before` and `after` hold only the fields that changed (whole objects for a
    creation or a deletion), as JSON-safe values.
    """

    __tablename__ = "activity_events"
    __table_args__ = (
        Index("ix_activity_events_owner_occurred", "owner_id", "occurred_at"),
        Index("ix_activity_events_owner_recorded", "owner_id", "recorded_at"),
        Index("ix_activity_events_object", "object_type", "object_id"),
    )

    owner_id: Mapped[str] = owner_fk()
    # When the change was made, and when it reached the server: later, for one made offline.
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    recorded_at: Mapped[datetime | None] = mapped_column(UTCDateTime, default=utcnow)
    object_type: Mapped[str] = mapped_column(String(32))
    object_id: Mapped[str] = mapped_column(String(ID_LENGTH))
    action: Mapped[str] = mapped_column(String(32))
    # web, api, mcp, cli or system; client names the MCP client or API token.
    origin: Mapped[str] = mapped_column(String(16))
    client: Mapped[str | None] = mapped_column(String(200))
    before: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    after: Mapped[dict[str, Any] | None] = mapped_column(JSON)


class OfflineChange(Base):
    """A change made offline that was received, with what came of it: sent again, it is not
    applied twice. Its id is given by the device."""

    __tablename__ = "offline_changes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    owner_id: Mapped[str] = owner_fk()
    device: Mapped[str] = mapped_column(String(64))
    made_at: Mapped[datetime] = mapped_column(UTCDateTime)
    received_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    outcome: Mapped[dict[str, Any]] = mapped_column(JSON)


class Reminder(IdMixin, TimestampMixin, Base):
    """A reminder of a task (PLA-06): at a fixed moment, or some minutes before the
    task's date and time. `sent_for` is the moment it last went off for: a reminder
    before a recurring task goes off again once the task moves to its next date.
    `occurrence` is set on a reminder put off: the date of the recurring task it was put
    off for, after which it is over."""

    __tablename__ = "reminders"
    __table_args__ = (
        CheckConstraint("(remind_at IS NULL) != (minutes_before IS NULL)", name="one_kind"),
    )

    owner_id: Mapped[str] = owner_fk()
    task_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("tasks.id", ondelete="CASCADE"), index=True
    )
    remind_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    minutes_before: Mapped[int | None] = mapped_column(Integer)
    sent_for: Mapped[datetime | None] = mapped_column(UTCDateTime)
    occurrence: Mapped[date | None] = mapped_column(Date)


class PushSubscription(IdMixin, TimestampMixin, Base):
    """A browser or phone that accepts Web Push notifications (NOT-01)."""

    __tablename__ = "push_subscriptions"

    owner_id: Mapped[str] = owner_fk()
    endpoint: Mapped[str] = mapped_column(String(1000), unique=True)
    p256dh: Mapped[str] = mapped_column(String(200))
    auth: Mapped[str] = mapped_column(String(100))
    user_agent: Mapped[str] = mapped_column(String(300), default="")
    last_error: Mapped[str | None] = mapped_column(String(300))


class ApiToken(IdMixin, TimestampMixin, Base):
    """A personal API token (API-02). Only its SHA-256 is kept: the token itself is
    shown once, when created."""

    __tablename__ = "api_tokens"

    owner_id: Mapped[str] = owner_fk()
    name: Mapped[str] = mapped_column(String(100))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    # The first characters of the token, to recognise it in the list.
    prefix: Mapped[str] = mapped_column(String(16))
    can_write: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    last_used_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Agenda(IdMixin, TimestampMixin, Base):
    """An external agenda whose appointments show on the calendar (PLA-09)."""

    __tablename__ = "agendas"

    owner_id: Mapped[str] = owner_fk()
    # "ics" or "exchange".
    kind: Mapped[str] = mapped_column(String(16))
    name: Mapped[str] = mapped_column(String(320))
    # How to reach it, as JSON encrypted by praxis.vault.
    access: Mapped[str] = mapped_column(Text)


class Feed(IdMixin, TimestampMixin, Base):
    """An iCal feed (PLA-08) of a project, a saved filter or, without either, every task."""

    __tablename__ = "feeds"

    owner_id: Mapped[str] = owner_fk()
    project_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("projects.id", ondelete="CASCADE")
    )
    filter_id: Mapped[str | None] = mapped_column(
        String(ID_LENGTH), ForeignKey("filters.id", ondelete="CASCADE")
    )
    # Whether the tasks without a time are in it, as whole days.
    whole_days: Mapped[bool] = mapped_column(Boolean, default=True)
    # The SHA-256 of the link's token, and the token itself encrypted by praxis.vault.
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    sealed_token: Mapped[str] = mapped_column(Text)
    last_read_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class Vacation(IdMixin, Base):
    """Days without reminders, which do not break the streaks (PLA-10)."""

    __tablename__ = "vacations"

    owner_id: Mapped[str] = owner_fk()
    start: Mapped[date] = mapped_column(Date)
    # Last day, included; None: until the user is back.
    end: Mapped[date | None] = mapped_column(Date)
    # Whether the tasks due meanwhile were dealt with on return.
    reviewed: Mapped[bool] = mapped_column(Boolean, default=False)


class Goals(Base):
    """The Karma goals (SUI-03) from `since` on, until the next row."""

    __tablename__ = "goals"

    owner_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    since: Mapped[date] = mapped_column(Date, primary_key=True)
    # Tasks to complete per day and per week; 0: no goal.
    daily: Mapped[int] = mapped_column(Integer)
    weekly: Mapped[int] = mapped_column(Integer)
    # ISO weekdays (1 is Monday) that do not break a streak.
    days_off: Mapped[list[int]] = mapped_column(JSON)


class McpCall(IdMixin, Base):
    """Journal of every MCP tool call (MCP-13): who, which tool, how it went."""

    __tablename__ = "mcp_calls"
    __table_args__ = (Index("ix_mcp_calls_owner_occurred", "owner_id", "occurred_at"),)

    owner_id: Mapped[str] = owner_fk()
    occurred_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    client: Mapped[str | None] = mapped_column(String(200))
    tool: Mapped[str] = mapped_column(String(64))
    # The arguments as compact JSON, cut at 2,000 characters.
    arguments: Mapped[str] = mapped_column(Text, default="")
    ok: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(String(500))
    duration_ms: Mapped[int] = mapped_column(Integer)


class OAuthClient(Base):
    """An MCP client registered dynamically (RFC 7591), such as claude.ai.

    `info` holds the registration as the MCP SDK models it; clients are not owned by a
    user until one approves them, which creates a grant.
    """

    __tablename__ = "oauth_clients"

    client_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    client_name: Mapped[str | None] = mapped_column(String(200))
    info: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)


class OAuthToken(IdMixin, Base):
    """An authorization code, access token or refresh token, stored as a SHA-256 hash.

    Tokens issued from the same approval share a `grant_id`: revoking any of them
    revokes the whole grant (access and refresh tokens alike).
    """

    __tablename__ = "oauth_tokens"
    __table_args__ = (
        CheckConstraint("kind IN ('code', 'access', 'refresh')", name="kind"),
        Index("ix_oauth_tokens_grant", "grant_id"),
    )

    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    kind: Mapped[str] = mapped_column(String(16))
    grant_id: Mapped[str] = mapped_column(String(ID_LENGTH))
    owner_id: Mapped[str] = owner_fk()
    client_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("oauth_clients.client_id", ondelete="CASCADE")
    )
    scopes: Mapped[str] = mapped_column(String(200))
    resource: Mapped[str | None] = mapped_column(String(500))
    # Authorization codes only: PKCE challenge and the redirect they were issued for.
    code_challenge: Mapped[str | None] = mapped_column(String(128))
    redirect_uri: Mapped[str | None] = mapped_column(String(2000))
    redirect_uri_provided_explicitly: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime)
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime)


class IdempotencyKey(Base):
    """The answer of an MCP write call, kept 24 hours under the key the client sent.

    A client that retries with the same key gets the first answer back instead of
    applying the change twice (MCP-09).
    """

    __tablename__ = "idempotency_keys"

    owner_id: Mapped[str] = mapped_column(
        String(ID_LENGTH), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(200), primary_key=True)
    tool: Mapped[str] = mapped_column(String(64))
    summary: Mapped[str] = mapped_column(Text)
    data: Mapped[Any] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utcnow, index=True)
