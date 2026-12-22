"""Titles of pasted links (SAI-06)."""

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor
from praxis.links import page_title

router = APIRouter(prefix="/links", tags=["links"])


class LinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    url: str = Field(description="An http or https address", max_length=2000)


class LinkTitleOut(BaseModel):
    title: str | None = Field(description="Null when the page has none or cannot be read")


# POST: the address stays out of the access log of the web server.
@router.post("/title")
def read_title(body: LinkIn, _actor: CurrentActor) -> LinkTitleOut:
    """Reads the title of a public web page, within a few seconds."""
    return LinkTitleOut(title=page_title(body.url))
