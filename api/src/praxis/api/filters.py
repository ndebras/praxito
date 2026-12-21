"""Filters (FIL-01 to FIL-04): run a query, saved filters, full-text search."""

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, ConfigDict, Field

from praxis import filters as language
from praxis import search
from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskOut, patch_fields
from praxis.domain import filters

router = APIRouter(tags=["filters"])


class FilterIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    query: str = Field(description="A filter query, such as 'today & #Work'")
    color: str | None = None
    is_favorite: bool | None = None


class FilterPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    query: str | None = None
    color: str | None = None
    is_favorite: bool | None = None
    item_order: int | None = None


class FilterOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    query: str
    color: str
    item_order: int
    is_favorite: bool


class FilterGroup(BaseModel):
    query: str = Field(description="One comma-separated part of the query")
    tasks: list[TaskOut]


@router.get("/filters")
def list_filters(actor: CurrentActor, db: Db) -> list[FilterOut]:
    return [FilterOut.model_validate(f) for f in filters.list_filters(db, actor)]


@router.post("/filters", status_code=status.HTTP_201_CREATED)
def create_filter(body: FilterIn, actor: CurrentActor, db: Db) -> FilterOut:
    """Saves a filter; a query that cannot run is refused (422, with its position)."""
    fields = body.model_dump(exclude_none=True)
    saved = filters.create_filter(db, actor, fields.pop("name"), fields.pop("query"), **fields)
    db.commit()
    return FilterOut.model_validate(saved)


@router.get("/filters/{filter_id}")
def get_filter(filter_id: str, actor: CurrentActor, db: Db) -> FilterOut:
    return FilterOut.model_validate(filters.get_filter(db, actor, filter_id))


@router.patch("/filters/{filter_id}")
def update_filter(filter_id: str, body: FilterPatch, actor: CurrentActor, db: Db) -> FilterOut:
    saved = filters.update_filter(db, actor, filter_id, **patch_fields(body, nullable=set()))
    db.commit()
    return FilterOut.model_validate(saved)


@router.delete("/filters/{filter_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_filter(filter_id: str, actor: CurrentActor, db: Db) -> None:
    filters.delete_filter(db, actor, filter_id)
    db.commit()


@router.get("/views/filter")
def run_filter(
    actor: CurrentActor, db: Db, query: str = Query(min_length=1, max_length=1000)
) -> list[FilterGroup]:
    """Runs a query: one group of smart-sorted tasks per comma-separated part. A query
    that cannot run gives 422 with the cause, `position` (0-based) and `length`."""
    results = language.run(db, actor, query)
    return [FilterGroup(query=r.query, tasks=TaskOut.many(db, r.tasks)) for r in results]


@router.get("/search")
def search_tasks(
    actor: CurrentActor,
    db: Db,
    q: str = Query(min_length=1, max_length=200),
    limit: int = Query(50, ge=1, le=200),
) -> list[TaskOut]:
    """Tasks whose title or description holds every word (as a prefix, accents and
    case ignored), open ones first, then by relevance."""
    return TaskOut.many(db, search.search_tasks(db, actor.user_id, q, limit=limit))
