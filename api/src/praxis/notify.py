"""Delivery of notifications (NOT-01, NOT-02): Web Push and email.

Each channel is off until its settings are set (docs/notifications.md). A push service
that answers 404 or 410 has forgotten the subscription: it is deleted.
"""

import json
import logging
import smtplib
import ssl
from dataclasses import asdict, dataclass
from email.message import EmailMessage

from pywebpush import WebPushException, webpush
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.models import PushSubscription
from praxis.settings import Settings

logger = logging.getLogger(__name__)


@dataclass
class Message:
    title: str
    body: str
    url: str
    tag: str
    task_id: str | None = None  # a reminder, which the notification can postpone
    reminder_id: str | None = None  # None with a task: its automatic reminder


def push_enabled(settings: Settings) -> bool:
    return bool(settings.vapid_public_key and settings.vapid_private_key)


def email_enabled(settings: Settings) -> bool:
    return bool(
        settings.smtp_host
        and settings.smtp_user
        and settings.smtp_password
        and settings.notify_email
    )


def send_push(session: Session, settings: Settings, owner_id: str, message: Message) -> int:
    """Sends to every subscription of the user; returns how many accepted it."""
    if not push_enabled(settings):
        return 0
    assert settings.vapid_private_key is not None  # noqa: S101 (checked above)
    payload = json.dumps(asdict(message))
    sent = 0
    subscriptions = session.scalars(
        select(PushSubscription).where(PushSubscription.owner_id == owner_id)
    )
    for subscription in list(subscriptions):
        try:
            webpush(
                subscription_info={
                    "endpoint": subscription.endpoint,
                    "keys": {"p256dh": subscription.p256dh, "auth": subscription.auth},
                },
                data=payload,
                vapid_private_key=settings.vapid_private_key.get_secret_value(),
                vapid_claims={"sub": settings.vapid_subject},
                ttl=3600,
                timeout=10,
            )
        except WebPushException as error:
            status = error.response.status_code if error.response is not None else None
            if status in (404, 410):
                session.delete(subscription)
            else:
                subscription.last_error = str(error)[:300]
                logger.warning("push to %s failed: %s", subscription.id, error)
            continue
        subscription.last_error = None
        sent += 1
    session.flush()
    return sent


def send_email(settings: Settings, message: Message) -> bool:
    if not email_enabled(settings):
        return False
    assert settings.smtp_password is not None  # noqa: S101 (checked above)
    email = EmailMessage()
    email["Subject"] = f"Praxito: {message.title}"
    email["From"] = settings.smtp_from or settings.smtp_user
    email["To"] = settings.notify_email
    email.set_content(f"{message.body}\n\n{message.url}\n")
    with smtplib.SMTP(str(settings.smtp_host), settings.smtp_port, timeout=20) as smtp:
        # Without a context, smtplib accepts any certificate and would hand over the password.
        smtp.starttls(context=ssl.create_default_context())
        smtp.login(str(settings.smtp_user), settings.smtp_password.get_secret_value())
        smtp.send_message(email)
    return True
