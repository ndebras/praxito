"""Saved filters (FIL-02): a name and a query, checked when saved."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis import filters as language
from praxis.domain import activity
from praxis.domain.actor import Actor
from praxis.domain.common import clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.filters.parser import OPERATORS, tokenize
from praxis.models import Filter

NAME_MAX = 200
QUERY_MAX = 1000
UPDATABLE = {"name", "query", "color", "is_favorite", "item_order"}


def get_filter(session: Session, actor: Actor, filter_id: str) -> Filter:
    found = session.get(Filter, filter_id)
    if found is None or found.owner_id != actor.user_id:
        raise NotFoundError(f"filter {filter_id} not found", field="filter_id")
    return found


def list_filters(session: Session, actor: Actor) -> list[Filter]:
    query = select(Filter).where(Filter.owner_id == actor.user_id)
    return list(session.scalars(query.order_by(Filter.item_order, Filter.id)))


def resolve_filter(session: Session, actor: Actor, ref: str) -> Filter:
    """A filter by id, or else by name (without case)."""
    found = session.get(Filter, ref)
    if found is not None and found.owner_id == actor.user_id:
        return found
    by_name = session.scalars(
        select(Filter).where(
            Filter.owner_id == actor.user_id, func.lower(Filter.name) == ref.strip().lower()
        )
    ).first()
    if by_name is None:
        raise NotFoundError(
            f"filter {ref!r} not found", field="filter", expected="a filter id or exact name"
        )
    return by_name


def _clean(session: Session, actor: Actor, fields: dict[str, Any]) -> dict[str, Any]:
    unknown = set(fields) - UPDATABLE
    if unknown:
        raise InvalidError(
            f"unknown filter field(s): {', '.join(sorted(unknown))}",
            field=sorted(unknown)[0],
            expected=", ".join(sorted(UPDATABLE)),
        )
    if "name" in fields:
        fields["name"] = clean_name(fields["name"], field="name", max_length=NAME_MAX)
    if "query" in fields:
        query = " ".join(str(fields["query"]).split())
        if len(query) > QUERY_MAX:
            raise InvalidError(
                f"the query is longer than {QUERY_MAX} characters",
                field="query",
                expected=f"at most {QUERY_MAX} characters",
            )
        language.check(session, actor, query)
        fields["query"] = query
    return fields


def create_filter(session: Session, actor: Actor, name: str, query: str, **fields: Any) -> Filter:
    fields = _clean(session, actor, {"name": name, "query": query, **fields})
    if "item_order" not in fields:
        current = session.scalar(
            select(func.max(Filter.item_order)).where(Filter.owner_id == actor.user_id)
        )
        fields["item_order"] = 0 if current is None else current + 1
    saved = Filter(owner_id=actor.user_id, **fields)
    session.add(saved)
    session.flush()
    activity.record(actor, saved, "created", after=activity.snapshot(saved))
    return saved


def update_filter(session: Session, actor: Actor, filter_id: str, **fields: Any) -> Filter:
    saved = get_filter(session, actor, filter_id)
    fields = _clean(session, actor, fields)
    before = activity.snapshot(saved)
    for key, value in fields.items():
        setattr(saved, key, value)
    session.flush()
    old, new = activity.diff(before, activity.snapshot(saved))
    if new:
        activity.record(actor, saved, "updated", before=old, after=new)
    return saved


def rename_label(session: Session, actor: Actor, old: str, new: str) -> None:
    """Makes the saved filters that name the label `old` follow its new name.

    Wildcards (`@home*`) stay as they are. The queries are not checked again: one that is
    broken for another reason must not prevent the renaming."""
    if any(char in OPERATORS for char in new):
        return  # the filter language cannot name such a label
    for saved in list_filters(session, actor):
        query = saved.query
        for token in reversed(tokenize(query)):
            text = token.text
            if text.startswith("@") and text[1:].strip().lower() == old.lower():
                end = token.position + len(text)
                query = f"{query[: token.position]}@{new}{query[end:]}"
        if query == saved.query:
            continue
        before = activity.snapshot(saved)
        saved.query = query
        session.flush()
        old_values, new_values = activity.diff(before, activity.snapshot(saved))
        activity.record(actor, saved, "updated", before=old_values, after=new_values)


def delete_filter(session: Session, actor: Actor, filter_id: str) -> None:
    saved = get_filter(session, actor, filter_id)
    activity.record(actor, saved, "deleted", before=activity.snapshot(saved))
    session.delete(saved)
    session.flush()
