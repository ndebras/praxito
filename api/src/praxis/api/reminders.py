"""Reminders (PLA-06) and Web Push subscriptions (NOT-01)."""

from datetime import datetime, timedelta
from typing import Literal

from fastapi import APIRouter, Request, status
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select

from praxis import notify
from praxis.api.deps import CurrentActor, Db
from praxis.db import utcnow
from praxis.domain import reminders
from praxis.models import PushSubscription, UserSettings
from praxis.settings import get_settings

router = APIRouter(tags=["reminders"])


class ReminderIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    remind_at: datetime | None = Field(None, description="A moment, with its offset")
    minutes_before: int | None = Field(None, description="Minutes before the task's time")


class ReminderOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    task_id: str
    remind_at: datetime | None
    minutes_before: int | None
    sent_for: datetime | None = Field(description="The moment it last went off for")


@router.get("/tasks/{task_id}/reminders")
def list_reminders(task_id: str, actor: CurrentActor, db: Db) -> list[ReminderOut]:
    return [ReminderOut.model_validate(r) for r in reminders.list_reminders(db, actor, task_id)]


@router.post("/tasks/{task_id}/reminders", status_code=status.HTTP_201_CREATED)
def add_reminder(task_id: str, body: ReminderIn, actor: CurrentActor, db: Db) -> ReminderOut:
    reminder = reminders.add_reminder(
        db, actor, task_id, remind_at=body.remind_at, minutes_before=body.minutes_before
    )
    db.commit()
    return ReminderOut.model_validate(reminder)


@router.patch("/reminders/{reminder_id}")
def change_reminder(reminder_id: str, body: ReminderIn, actor: CurrentActor, db: Db) -> ReminderOut:
    """Gives a reminder another moment, of either kind."""
    reminder = reminders.change_reminder(
        db, actor, reminder_id, remind_at=body.remind_at, minutes_before=body.minutes_before
    )
    db.commit()
    return ReminderOut.model_validate(reminder)


class PostponeIn(BaseModel):
    """Either `until`, or `minutes` from the notification button."""

    model_config = ConfigDict(extra="forbid")

    until: datetime | None = Field(None, description="The new moment, with its offset")
    minutes: int | None = Field(
        None,
        ge=1,
        le=reminders.MAX_MINUTES_BEFORE,
        description="That many minutes from now, for a reminder that has just gone off",
    )
    reminder_id: str | None = Field(None, description="Null: the automatic reminder")

    @model_validator(mode="after")
    def one_moment(self) -> "PostponeIn":
        if (self.until is None) == (self.minutes is None):
            raise ValueError("give either until or minutes")
        return self


@router.post("/tasks/{task_id}/reminders/postpone")
def postpone_reminder(task_id: str, body: PostponeIn, actor: CurrentActor, db: Db) -> ReminderOut:
    """Puts a reminder off. One before the task's time is skipped this time only."""
    until = body.until or utcnow() + timedelta(minutes=body.minutes or 0)
    reminder = reminders.postpone(
        db,
        actor,
        task_id,
        until,
        reminder_id=body.reminder_id,
        gone_off=body.minutes is not None,
    )
    db.commit()
    return ReminderOut.model_validate(reminder)


@router.delete("/reminders/{reminder_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_reminder(reminder_id: str, actor: CurrentActor, db: Db) -> None:
    reminders.delete_reminder(db, actor, reminder_id)
    db.commit()


class ReminderSettings(BaseModel):
    """The user's choices; a field left out is not changed."""

    model_config = ConfigDict(extra="forbid")

    auto_reminder_minutes: int | None = Field(
        None,
        ge=0,
        le=reminders.MAX_MINUTES_BEFORE,
        description="Automatic reminder before every task with a time; null: none",
    )
    reminder_email: Literal["never", "fallback", "always"] = Field(
        "fallback",
        description="Reminders by email: never, only when no notification went out, or always",
    )


@router.patch("/settings/reminders")
def change_reminder_settings(
    body: ReminderSettings, actor: CurrentActor, db: Db
) -> ReminderSettings:
    settings = db.get_one(UserSettings, actor.user_id)
    for key in body.model_fields_set:
        setattr(settings, key, getattr(body, key))
    db.commit()
    return ReminderSettings.model_validate(
        {key: getattr(settings, key) for key in ReminderSettings.model_fields}
    )


class PushConfigOut(BaseModel):
    public_key: str | None = Field(description="VAPID key for PushManager.subscribe; null: off")
    email: bool = Field(description="Whether the server can send emails")


class SubscriptionKeys(BaseModel):
    p256dh: str = Field(max_length=200)
    auth: str = Field(max_length=100)


class SubscriptionIn(BaseModel):
    """PushSubscription.toJSON() from the browser."""

    endpoint: str = Field(max_length=1000, pattern=r"^https://")
    keys: SubscriptionKeys


class EndpointIn(BaseModel):
    endpoint: str


@router.get("/push/config")
def push_config(actor: CurrentActor) -> PushConfigOut:
    settings = get_settings()
    return PushConfigOut(
        public_key=settings.vapid_public_key if notify.push_enabled(settings) else None,
        email=notify.email_enabled(settings),
    )


@router.post("/push/subscriptions", status_code=status.HTTP_204_NO_CONTENT)
def subscribe(body: SubscriptionIn, request: Request, actor: CurrentActor, db: Db) -> None:
    """Registers this browser for notifications (again: the endpoint is the key)."""
    found = db.scalars(
        select(PushSubscription).where(PushSubscription.endpoint == body.endpoint)
    ).first()
    if found is None:
        found = PushSubscription(endpoint=body.endpoint)
        db.add(found)
    found.owner_id = actor.user_id
    found.p256dh = body.keys.p256dh
    found.auth = body.keys.auth
    found.user_agent = request.headers.get("User-Agent", "")[:300]
    found.last_error = None
    db.commit()


@router.post("/push/unsubscribe", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe(body: EndpointIn, actor: CurrentActor, db: Db) -> None:
    found = db.scalars(
        select(PushSubscription).where(
            PushSubscription.endpoint == body.endpoint, PushSubscription.owner_id == actor.user_id
        )
    ).first()
    if found is not None:
        db.delete(found)
        db.commit()


class TestOut(BaseModel):
    push: int = Field(description="Devices that accepted the push")
    email: bool


@router.post("/push/test")
def test_notification(actor: CurrentActor, db: Db) -> TestOut:
    """Sends a test notification to every device of the user, and by email."""
    settings = get_settings()
    message = notify.Message(
        title="Praxito notifications work",
        body="Reminders will arrive like this one.",
        url=f"{settings.base_url.rstrip('/')}/settings",
        tag="test",
    )
    pushed = notify.send_push(db, settings, actor.user_id, message)
    try:
        emailed = notify.send_email(settings, message)
    except OSError:
        emailed = False
    db.commit()
    return TestOut(push=pushed, email=emailed)
