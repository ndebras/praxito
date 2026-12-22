"""The iCal documents behind the feeds (PLA-08), on public but secret links."""

from datetime import UTC, datetime, timedelta

from fastapi import FastAPI, HTTPException, Response
from icalendar import Calendar, Event
from sqlalchemy.orm import Session

from praxis.api.deps import Db
from praxis.appointments.ics import OWN_UID_SUFFIX
from praxis.domain import feeds, views
from praxis.domain.actor import Actor
from praxis.domain.text import plain_title
from praxis.models import Feed
from praxis.settings import Settings

# How long a task without a duration lasts, as on Praxito's own calendar.
DEFAULT_MINUTES = 30
# iCal goes from 1 (highest) to 9; P4 means no priority.
PRIORITIES = {1: 1, 2: 4, 3: 6}


def document(session: Session, feed: Feed, base_url: str) -> bytes:
    calendar = Calendar()
    calendar.add("prodid", "-//Praxito//Praxito ToDo List//EN")
    calendar.add("version", "2.0")
    calendar.add("method", "PUBLISH")
    calendar.add("x-wr-calname", f"Praxito: {feeds.name_of(session, feed)}")
    calendar.add("x-published-ttl", "PT15M")
    zone = views.user_zone(session, Actor(user_id=feed.owner_id, origin="system"))
    for task, entry in feeds.entries(session, feed):
        event = Event()
        # The due date keeps its id when the task moves; the later dates have their own.
        suffix = f"-{entry.day:%Y%m%d}" if entry.projected else ""
        event.add("uid", f"{task.id}{suffix}{OWN_UID_SUFFIX}")
        event.add("summary", plain_title(task.content))
        event.add("dtstamp", task.updated_at)
        event.add("last-modified", task.updated_at)
        if entry.time is None:
            event.add("dtstart", entry.day)
            event.add("dtend", entry.day + timedelta(days=1))
            event.add("transp", "TRANSPARENT")
        else:
            start = datetime.combine(entry.day, entry.time, zone).astimezone(UTC)
            event.add("dtstart", start)
            length = timedelta(minutes=task.duration_minutes or DEFAULT_MINUTES)
            event.add("dtend", start + length)
        link = f"{base_url.rstrip('/')}/today?task={task.id}"
        event.add("url", link)
        event.add("description", f"{task.description}\n\n{link}".strip())
        if task.priority in PRIORITIES:
            event.add("priority", PRIORITIES[task.priority])
        if task.labels:
            event.add("categories", sorted(label.name for label in task.labels))
        calendar.add_component(event)
    content: bytes = calendar.to_ical()
    return content


def install_ical(app: FastAPI, settings: Settings) -> None:
    @app.api_route("/ical/{token}.ics", methods=["GET", "HEAD"], include_in_schema=False)
    def ical(token: str, db: Db) -> Response:
        feed = feeds.find_by_token(db, token)
        if feed is None:
            raise HTTPException(404, "This link does not exist, or was revoked.")
        return Response(
            document(db, feed, settings.base_url),
            media_type="text/calendar; charset=utf-8",
            headers={"Cache-Control": "private, max-age=300", "X-Robots-Tag": "noindex"},
        )
