"""iCal feeds (PLA-08): secret links that show tasks in another calendar app.

Whoever has the link reads the tasks, without signing in. The database keeps the hash of
its token, to find the feed, and the token encrypted, to show the link again in Settings.
Deleting a feed revokes its link at once.
"""

import hashlib
import secrets
from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis import filters as language
from praxis.db import utcnow
from praxis.domain import calendar, filters, projects, views
from praxis.domain.actor import Actor
from praxis.domain.calendar import Entry
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Feed, Filter, Project, Task
from praxis.vault import Vault

MAX_FEEDS = 20
# Later dates of recurring tasks are given this far ahead; so are tasks with a date.
DAYS_AHEAD = 366
# Last use is written at most this often: calendar apps ask again and again.
TOUCH_EVERY = timedelta(minutes=15)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_feed(
    session: Session,
    actor: Actor,
    vault: Vault,
    *,
    project_id: str | None = None,
    filter_id: str | None = None,
    whole_days: bool = True,
) -> Feed:
    """A feed of a project or of a saved filter, or of every task without either."""
    if project_id is not None and filter_id is not None:
        raise InvalidError("give project_id or filter_id, not both", field="filter_id")
    if project_id is not None:
        projects.get_project(session, actor, project_id)
    if filter_id is not None:
        filters.get_filter(session, actor, filter_id)
    if len(list_feeds(session, actor)) >= MAX_FEEDS:
        raise InvalidError(f"at most {MAX_FEEDS} feeds")
    token = secrets.token_urlsafe(32)
    feed = Feed(
        owner_id=actor.user_id,
        project_id=project_id,
        filter_id=filter_id,
        whole_days=whole_days,
        token_hash=_hash(token),
        sealed_token=vault.seal({"token": token}),
    )
    session.add(feed)
    session.flush()
    return feed


def list_feeds(session: Session, actor: Actor) -> list[Feed]:
    query = select(Feed).where(Feed.owner_id == actor.user_id).order_by(Feed.id)
    return list(session.scalars(query))


def get_feed(session: Session, actor: Actor, feed_id: str) -> Feed:
    feed = session.get(Feed, feed_id)
    if feed is None or feed.owner_id != actor.user_id:
        raise NotFoundError(f"feed {feed_id} not found", field="feed_id")
    return feed


def token_of(feed: Feed, vault: Vault) -> str | None:
    """None when it was sealed with another secret: the link works, but cannot be shown."""
    content = vault.open(feed.sealed_token)
    return str(content["token"]) if content else None


def name_of(session: Session, feed: Feed) -> str:
    if feed.project_id is not None:
        return session.get_one(Project, feed.project_id).name
    if feed.filter_id is not None:
        return session.get_one(Filter, feed.filter_id).name
    return "All tasks"


def find_by_token(session: Session, token: str) -> Feed | None:
    """The feed behind a link, its last use updated."""
    feed = session.scalars(select(Feed).where(Feed.token_hash == _hash(token))).first()
    now = utcnow()
    if feed is not None and (feed.last_read_at is None or now - feed.last_read_at >= TOUCH_EVERY):
        feed.last_read_at = now
        session.commit()
    return feed


def entries(session: Session, feed: Feed) -> list[tuple[Task, Entry]]:
    """The open tasks of the feed on their dates, overdue ones included."""
    actor = Actor(user_id=feed.owner_id, origin="system")
    if feed.project_id is not None:
        found = views.project_tasks(session, actor, feed.project_id)
    elif feed.filter_id is not None:
        parts = language.run(session, actor, session.get_one(Filter, feed.filter_id).query)
        found = list({task.id: task for part in parts for task in part.tasks}.values())
    else:
        found = calendar.dated_tasks(session, actor)
    tasks = {task.id: task for task in found if task.due_date and not task.is_completed}
    if not tasks:
        return []
    first = min(task.due_date for task in tasks.values() if task.due_date) - timedelta(days=1)
    last = views.today(session, actor) + timedelta(days=DAYS_AHEAD)
    placed = calendar.place(session, actor, list(tasks.values()), first, last)
    return [
        (tasks[entry.task_id], entry)
        for entry in placed
        if feed.whole_days or entry.time is not None
    ]
