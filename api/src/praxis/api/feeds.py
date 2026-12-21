from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import Db
from praxis.auth import web_actor
from praxis.domain import feeds
from praxis.domain.actor import Actor
from praxis.models import Feed
from praxis.settings import get_settings
from praxis.vault import Vault

router = APIRouter(tags=["feeds"])
WebActor = Annotated[Actor, Depends(web_actor)]


def _vault(request: Request) -> Vault:
    vault: Vault = request.app.state.vault
    return vault


AppVault = Annotated[Vault, Depends(_vault)]


class FeedIn(BaseModel):
    """Without project_id nor filter_id, the feed holds every task."""

    model_config = ConfigDict(extra="forbid")

    project_id: str | None = None
    filter_id: str | None = None
    whole_days: bool = Field(True, description="Also the tasks without a time, on whole days")


class FeedChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    whole_days: bool


class FeedOut(BaseModel):
    id: str
    name: str = Field(description="Of its project or filter")
    project_id: str | None
    filter_id: str | None
    whole_days: bool
    url: str | None = Field(
        description="The secret link; null when it can no longer be decrypted (it still works)"
    )
    last_read_at: datetime | None


def _out(db: Db, vault: Vault, feed: Feed) -> FeedOut:
    token = feeds.token_of(feed, vault)
    base = get_settings().base_url.rstrip("/")
    return FeedOut(
        id=feed.id,
        name=feeds.name_of(db, feed),
        project_id=feed.project_id,
        filter_id=feed.filter_id,
        whole_days=feed.whole_days,
        url=f"{base}/ical/{token}.ics" if token else None,
        last_read_at=feed.last_read_at,
    )


@router.get("/settings/feeds")
def list_feeds(actor: WebActor, vault: AppVault, db: Db) -> list[FeedOut]:
    return [_out(db, vault, feed) for feed in feeds.list_feeds(db, actor)]


@router.post("/settings/feeds", status_code=status.HTTP_201_CREATED)
def create_feed(body: FeedIn, actor: WebActor, vault: AppVault, db: Db) -> FeedOut:
    """Creates an iCal feed (PLA-08) of a project, of a saved filter or of every task.
    Whoever has its link reads these tasks."""
    feed = feeds.create_feed(
        db,
        actor,
        vault,
        project_id=body.project_id,
        filter_id=body.filter_id,
        whole_days=body.whole_days,
    )
    db.commit()
    return _out(db, vault, feed)


@router.patch("/settings/feeds/{feed_id}")
def change_feed(
    feed_id: str, body: FeedChange, actor: WebActor, vault: AppVault, db: Db
) -> FeedOut:
    feed = feeds.get_feed(db, actor, feed_id)
    feed.whole_days = body.whole_days
    db.commit()
    return _out(db, vault, feed)


@router.delete("/settings/feeds/{feed_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_feed(feed_id: str, actor: WebActor, db: Db) -> None:
    """Revokes the link at once."""
    db.delete(feeds.get_feed(db, actor, feed_id))
    db.commit()
