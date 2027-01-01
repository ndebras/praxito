"""Background worker (NOT-01 to NOT-03): sends due reminders and empties the trash.

It runs in a thread of the app process, every `worker_interval_seconds`: one process
per environment (uvicorn without --workers), so no reminder goes out twice. A failure
is logged and the next round tries again.
"""

import logging
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timedelta

from fastapi import FastAPI

from praxis import notify
from praxis.db import get_session_factory, utcnow
from praxis.domain import attachments, comments, offline, reminders, tasks
from praxis.domain.text import plain_title
from praxis.models import UserSettings
from praxis.settings import Settings

logger = logging.getLogger(__name__)
PURGE_EVERY = timedelta(hours=6)


def _message(due: reminders.Due, settings: Settings) -> notify.Message:
    task = due.task
    at = f" at {task.due_time:%H:%M}" if task.due_time else ""
    return notify.Message(
        title=plain_title(task.content),
        body=f"Reminder{at}" + (f": {task.description[:120]}" if task.description else ""),
        url=f"{settings.base_url.rstrip('/')}/today?task={task.id}",
        tag=f"reminder-{due.reminder.id if due.reminder else task.id}",
        task_id=task.id,
        reminder_id=due.reminder.id if due.reminder else None,
    )


def send_reminders(settings: Settings, now: datetime | None = None) -> int:
    """Sends every due reminder by push, and by email as the user chose (never, only when
    no notification went out, or always); returns how many went off."""
    with get_session_factory()() as session:
        due = reminders.due_reminders(session, now)
        for item in due:
            message = _message(item, settings)
            owner_id = item.task.owner_id
            pushed = notify.send_push(session, settings, owner_id, message)
            choice = session.get_one(UserSettings, owner_id).reminder_email
            if choice == "always" or (choice == "fallback" and pushed == 0):
                try:
                    notify.send_email(settings, message)
                except OSError as error:  # smtplib errors are OSErrors
                    logger.warning("reminder email failed: %s", error)
            reminders.mark_sent(item)
        session.commit()
        return len(due)


def purge_trash(settings: Settings) -> int:
    with get_session_factory()() as session:
        count = tasks.purge_trash(session)
        comments.purge_deleted(session)
        offline.forget_old(session)
        attachments.purge_unused(session)
        session.commit()
        attachments.sweep_files(session, settings)
        return count


class Worker:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.stop = threading.Event()
        self.thread = threading.Thread(target=self.run, name="praxis-worker", daemon=True)
        self.last_purge: datetime | None = None

    def round(self) -> None:
        sent = send_reminders(self.settings)
        if sent:
            logger.info("%d reminder(s) sent", sent)
        if self.last_purge is None or utcnow() - self.last_purge >= PURGE_EVERY:
            purged = purge_trash(self.settings)
            self.last_purge = utcnow()
            if purged:
                logger.info("%d task(s) purged from the trash", purged)

    def run(self) -> None:
        while not self.stop.is_set():
            try:
                self.round()
            except Exception:
                logger.exception("worker round failed")
            self.stop.wait(self.settings.worker_interval_seconds)

    def start(self) -> None:
        self.thread.start()

    def close(self) -> None:
        self.stop.set()
        self.thread.join(timeout=10)


def install_worker(app: FastAPI, settings: Settings) -> None:
    """Runs the worker while the app runs; not in tests nor when disabled."""
    if not settings.worker_enabled or settings.environment == "test":
        return
    previous = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(app_: FastAPI) -> AsyncIterator[None]:
        worker = Worker(settings)
        worker.start()
        try:
            async with previous(app_):
                yield
        finally:
            worker.close()

    app.router.lifespan_context = lifespan
