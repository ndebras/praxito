"""Labels (ORG-05): unique names per user, compared without case."""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis.domain import activity, filters
from praxis.domain.actor import Actor
from praxis.domain.common import clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Label

NAME_MAX = 100
UPDATABLE = {"name", "color", "is_favorite", "item_order"}


def get_label(session: Session, actor: Actor, label_id: str) -> Label:
    label = session.get(Label, label_id)
    if label is None or label.owner_id != actor.user_id:
        raise NotFoundError(f"label {label_id} not found", field="label_id")
    return label


def find_label(session: Session, actor: Actor, name: str) -> Label | None:
    return session.scalars(
        select(Label).where(
            Label.owner_id == actor.user_id, func.lower(Label.name) == name.strip().lower()
        )
    ).one_or_none()


def list_labels(session: Session, actor: Actor) -> list[Label]:
    return list(
        session.scalars(
            select(Label)
            .where(Label.owner_id == actor.user_id)
            .order_by(Label.item_order, Label.id)
        )
    )


def _clean(fields: dict[str, Any]) -> dict[str, Any]:
    unknown = set(fields) - UPDATABLE
    if unknown:
        raise InvalidError(
            f"unknown label field(s): {', '.join(sorted(unknown))}",
            field=sorted(unknown)[0],
            expected=", ".join(sorted(UPDATABLE)),
        )
    if "name" in fields:
        name = clean_name(fields["name"], field="name", max_length=NAME_MAX)
        if any(char.isspace() for char in name) or name.startswith("@"):
            raise InvalidError(
                "label names have no spaces and no leading @",
                field="name",
                expected="a single word, such as waiting or home-office",
            )
        fields["name"] = name
    return fields


def create_label(session: Session, actor: Actor, name: str, **fields: Any) -> Label:
    fields = _clean({"name": name, **fields})
    if find_label(session, actor, fields["name"]) is not None:
        raise InvalidError(f"label {fields['name']!r} already exists", field="name")
    if "item_order" not in fields:
        current = session.scalar(
            select(func.max(Label.item_order)).where(Label.owner_id == actor.user_id)
        )
        fields["item_order"] = 0 if current is None else current + 1
    label = Label(owner_id=actor.user_id, **fields)
    session.add(label)
    session.flush()
    activity.record(actor, label, "created", after=activity.snapshot(label))
    return label


def ensure_labels(session: Session, actor: Actor, names: Iterable[str]) -> list[Label]:
    """The labels with these names, created when missing (quick add, MCP)."""
    labels: list[Label] = []
    for name in names:
        label = find_label(session, actor, name) or create_label(session, actor, name)
        if label not in labels:
            labels.append(label)
    return labels


def update_label(session: Session, actor: Actor, label_id: str, **fields: Any) -> Label:
    """Changes a label; the saved filters that name it follow a new name."""
    label = get_label(session, actor, label_id)
    fields = _clean(fields)
    if "name" in fields:
        existing = find_label(session, actor, fields["name"])
        if existing is not None and existing.id != label.id:
            raise InvalidError(f"label {fields['name']!r} already exists", field="name")
    old_name = label.name
    before = activity.snapshot(label)
    for key, value in fields.items():
        setattr(label, key, value)
    session.flush()
    old, new = activity.diff(before, activity.snapshot(label))
    if new:
        activity.record(actor, label, "updated", before=old, after=new)
    if label.name != old_name:
        filters.rename_label(session, actor, old_name, label.name)
    return label


def delete_label(session: Session, actor: Actor, label_id: str) -> None:
    """Deletes the label; its tasks keep existing without it."""
    label = get_label(session, actor, label_id)
    activity.record(actor, label, "deleted", before=activity.snapshot(label))
    session.delete(label)
    session.flush()


def resolve_label(session: Session, actor: Actor, ref: str) -> Label:
    """A label by id, or else by name (without case and without a leading @)."""
    label = session.get(Label, ref)
    if label is not None and label.owner_id == actor.user_id:
        return label
    found = find_label(session, actor, ref.removeprefix("@"))
    if found is None:
        raise NotFoundError(
            f"label {ref!r} not found", field="label", expected="a label id or exact name"
        )
    return found
