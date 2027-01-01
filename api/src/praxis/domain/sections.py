"""Sections (ORG-03): named groups of tasks inside a project, ordered and archivable."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain import activity, projects
from praxis.domain.actor import Actor
from praxis.domain.common import clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Section, Task

NAME_MAX = 200
UPDATABLE = {"name", "description"}


def get_section(session: Session, actor: Actor, section_id: str) -> Section:
    section = session.get(Section, section_id)
    if section is None or section.owner_id != actor.user_id:
        raise NotFoundError(f"section {section_id} not found", field="section_id")
    return section


def list_sections(
    session: Session,
    actor: Actor,
    project_id: str | None = None,
    *,
    include_archived: bool = False,
) -> list[Section]:
    """Sections in their order, of one project or of all projects."""
    query = select(Section).where(Section.owner_id == actor.user_id)
    if project_id is not None:
        projects.get_project(session, actor, project_id)
        query = query.where(Section.project_id == project_id)
    if not include_archived:
        query = query.where(Section.is_archived.is_(False))
    return list(session.scalars(query.order_by(Section.section_order, Section.id)))


def _check_fields(fields: dict[str, Any]) -> dict[str, Any]:
    unknown = set(fields) - UPDATABLE
    if unknown:
        raise InvalidError(
            f"unknown section field(s): {', '.join(sorted(unknown))}",
            field=sorted(unknown)[0],
            expected=", ".join(sorted(UPDATABLE)),
        )
    if "name" in fields:
        fields["name"] = clean_name(fields["name"], field="name", max_length=NAME_MAX)
    return fields


def create_section(
    session: Session, actor: Actor, project_id: str, name: str, **fields: Any
) -> Section:
    """Adds a section at the end of the project."""
    fields = _check_fields({"name": name, **fields})
    project = projects.get_project(session, actor, project_id)
    if project.is_archived:
        raise InvalidError("the project is archived", field="project_id")
    last = session.scalar(
        select(func.max(Section.section_order)).where(Section.project_id == project.id)
    )
    section = Section(
        owner_id=actor.user_id,
        project_id=project.id,
        section_order=0 if last is None else last + 1,
        **fields,
    )
    session.add(section)
    session.flush()
    activity.record(actor, section, "created", after=activity.snapshot(section))
    return section


def update_section(session: Session, actor: Actor, section_id: str, **fields: Any) -> Section:
    section = get_section(session, actor, section_id)
    fields = _check_fields(fields)
    before = activity.snapshot(section)
    for key, value in fields.items():
        setattr(section, key, value)
    session.flush()
    old, new = activity.diff(before, activity.snapshot(section))
    if new:
        activity.record(actor, section, "updated", before=old, after=new)
    return section


def move_section(session: Session, actor: Actor, section_id: str, index: int) -> Section:
    """Puts the section at `index` among the sections of its project."""
    section = get_section(session, actor, section_id)
    siblings = [
        s
        for s in list_sections(session, actor, section.project_id, include_archived=True)
        if s.id != section.id
    ]
    siblings.insert(max(0, min(index, len(siblings))), section)
    for order, sibling in enumerate(siblings):
        sibling.section_order = order
    activity.record(actor, section, "moved", after={"section_order": section.section_order})
    session.flush()
    return section


def set_archived(session: Session, actor: Actor, section_id: str, archived: bool) -> Section:
    """Archives a section (its tasks are hidden with it) or restores it."""
    section = get_section(session, actor, section_id)
    if section.is_archived != archived:
        section.is_archived = archived
        activity.record(
            actor,
            section,
            "archived" if archived else "unarchived",
            before={"is_archived": not archived},
            after={"is_archived": archived},
        )
        session.flush()
    return section


def delete_section(session: Session, actor: Actor, section_id: str) -> int:
    """Deletes the section; its tasks go to the trash. Returns how many tasks went."""
    section = get_section(session, actor, section_id)
    now = utcnow()
    count = 0
    for task in session.scalars(select(Task).where(Task.section_id == section.id)):
        # Tasks stay restorable: they come back without a section.
        task.section_id = None
        if task.deleted_at is None:
            task.deleted_at = now
            activity.record(actor, task, "deleted", before={"section_id": section.id})
            count += 1
    activity.record(actor, section, "deleted", before=activity.snapshot(section))
    # Before the section goes: the database would delete the tasks still in it.
    session.flush()
    session.delete(section)
    session.flush()
    return count


def resolve_section(
    session: Session, actor: Actor, ref: str, project_id: str | None = None
) -> Section:
    """A section by id, or by name (without case) in `project_id` when given."""
    section = session.get(Section, ref)
    if section is not None and section.owner_id == actor.user_id:
        return section
    query = select(Section).where(
        Section.owner_id == actor.user_id, func.lower(Section.name) == ref.strip().lower()
    )
    if project_id is not None:
        query = query.where(Section.project_id == project_id)
    found = list(session.scalars(query.order_by(Section.is_archived, Section.section_order)))
    if not found:
        raise NotFoundError(
            f"section {ref!r} not found", field="section", expected="a section id or exact name"
        )
    if len({s.project_id for s in found}) > 1:
        raise InvalidError(
            f"several projects have a section {ref!r}",
            field="section",
            expected="a section id, or also give the project",
        )
    return found[0]
