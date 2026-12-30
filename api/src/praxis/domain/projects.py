"""Projects (ORG-01, ORG-02): sub-projects on 3 levels, the system Inbox."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis.domain import activity
from praxis.domain.actor import Actor
from praxis.domain.common import clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Project

MAX_DEPTH = 3
NAME_MAX = 200
UPDATABLE = {"name", "description", "color", "icon", "is_favorite", "view_style", "parent_id"}
VIEW_STYLES = {"list", "board", "calendar", "table"}


def get_project(session: Session, actor: Actor, project_id: str) -> Project:
    project = session.get(Project, project_id)
    if project is None or project.owner_id != actor.user_id:
        raise NotFoundError(f"project {project_id} not found", field="project_id")
    return project


def get_inbox(session: Session, actor: Actor) -> Project:
    """The user's Inbox, looked up once per session (it never changes)."""
    key = ("inbox", actor.user_id)
    inbox = session.info.get(key)
    if inbox is None or inbox not in session:
        inbox = session.scalars(
            select(Project)
            .where(Project.owner_id == actor.user_id, Project.is_inbox)
            .execution_options(autoflush=False)
        ).one()
        session.info[key] = inbox
    found: Project = inbox
    return found


def list_projects(
    session: Session, actor: Actor, *, include_archived: bool = False
) -> list[Project]:
    query = select(Project).where(Project.owner_id == actor.user_id)
    if not include_archived:
        query = query.where(Project.is_archived.is_(False))
    return list(session.scalars(query.order_by(Project.child_order, Project.id)))


def _children(session: Session, project: Project) -> list[Project]:
    return list(session.scalars(select(Project).where(Project.parent_id == project.id)))


def _descendants(session: Session, project: Project) -> list[Project]:
    found: list[Project] = []
    stack = _children(session, project)
    while stack:
        child = stack.pop()
        found.append(child)
        stack.extend(_children(session, child))
    return found


def _depth(session: Session, project: Project) -> int:
    """1 for a top-level project."""
    depth = 1
    while project.parent_id is not None:
        project = session.get_one(Project, project.parent_id)
        depth += 1
    return depth


def _height(session: Session, project: Project) -> int:
    """1 for a project without sub-projects."""
    return 1 + max((_height(session, child) for child in _children(session, project)), default=0)


def _check_parent(session: Session, actor: Actor, project: Project | None, parent_id: str) -> None:
    parent = get_project(session, actor, parent_id)
    if parent.is_inbox:
        raise InvalidError("the Inbox cannot have sub-projects", field="parent_id")
    if parent.is_archived:
        raise InvalidError("the parent project is archived", field="parent_id")
    if project is not None and (
        parent.id == project.id or parent in _descendants(session, project)
    ):
        raise InvalidError("a project cannot be moved under itself", field="parent_id")
    height = 1 if project is None else _height(session, project)
    if _depth(session, parent) + height > MAX_DEPTH:
        raise InvalidError(
            f"sub-projects are limited to {MAX_DEPTH} levels",
            field="parent_id",
            expected=f"a parent at most {MAX_DEPTH - height} level(s) deep",
        )


def _next_order(session: Session, actor: Actor, parent_id: str | None) -> int:
    same_parent = (
        Project.parent_id.is_(None) if parent_id is None else Project.parent_id == parent_id
    )
    current = session.scalar(
        select(func.max(Project.child_order)).where(Project.owner_id == actor.user_id, same_parent)
    )
    return 0 if current is None else current + 1


def _check_fields(fields: dict[str, Any]) -> dict[str, Any]:
    unknown = set(fields) - UPDATABLE
    if unknown:
        raise InvalidError(
            f"unknown project field(s): {', '.join(sorted(unknown))}",
            field=sorted(unknown)[0],
            expected=", ".join(sorted(UPDATABLE)),
        )
    if "name" in fields:
        fields["name"] = clean_name(fields["name"], field="name", max_length=NAME_MAX)
    if "view_style" in fields and fields["view_style"] not in VIEW_STYLES:
        raise InvalidError(
            "unknown view style", field="view_style", expected=", ".join(sorted(VIEW_STYLES))
        )
    return fields


def create_project(session: Session, actor: Actor, name: str, **fields: Any) -> Project:
    fields = _check_fields({"name": name, **fields})
    parent_id = fields.get("parent_id")
    if parent_id is not None:
        _check_parent(session, actor, None, parent_id)
    project = Project(
        owner_id=actor.user_id, child_order=_next_order(session, actor, parent_id), **fields
    )
    session.add(project)
    session.flush()
    activity.record(actor, project, "created", after=activity.snapshot(project))
    return project


def update_project(session: Session, actor: Actor, project_id: str, **fields: Any) -> Project:
    project = get_project(session, actor, project_id)
    fields = _check_fields(fields)
    if project.is_inbox and set(fields) & {"name", "parent_id"}:
        raise InvalidError("the Inbox cannot be renamed or moved", field="project_id")
    if fields.get("parent_id") is not None and fields["parent_id"] != project.parent_id:
        _check_parent(session, actor, project, fields["parent_id"])
    before = activity.snapshot(project)
    if "parent_id" in fields and fields["parent_id"] != project.parent_id:
        # Last under its new parent, as a new project.
        project.child_order = _next_order(session, actor, fields["parent_id"])
    for key, value in fields.items():
        setattr(project, key, value)
    session.flush()
    old, new = activity.diff(before, activity.snapshot(project))
    if new:
        activity.record(actor, project, "updated", before=old, after=new)
    return project


def move_project(session: Session, actor: Actor, project_id: str, index: int) -> Project:
    """Puts the project at `index` among the projects of the same parent (ORG-02). The Inbox
    and archived projects do not count; archived ones stay next to the same project."""
    project = get_project(session, actor, project_id)
    if project.is_inbox:
        raise InvalidError("the Inbox cannot be moved", field="project_id")
    if project.is_archived:
        raise InvalidError("the project is archived", field="project_id")
    siblings = [
        p
        for p in list_projects(session, actor, include_archived=True)
        if p.parent_id == project.parent_id and not p.is_inbox and p.id != project.id
    ]
    shown = [p for p in siblings if not p.is_archived]
    at = siblings.index(shown[index]) if index < len(shown) else len(siblings)
    siblings.insert(at, project)
    for order, sibling in enumerate(siblings):
        sibling.child_order = order
    activity.record(actor, project, "moved", after={"child_order": project.child_order})
    session.flush()
    return project


def _set_archived(session: Session, actor: Actor, project_id: str, archived: bool) -> Project:
    project = get_project(session, actor, project_id)
    if project.is_inbox:
        raise InvalidError("the Inbox cannot be archived", field="project_id")
    if (
        not archived
        and project.parent_id is not None
        and session.get_one(Project, project.parent_id).is_archived
    ):
        raise InvalidError("restore the parent project first", field="project_id")
    for target in [project, *_descendants(session, project)]:
        if target.is_archived != archived:
            target.is_archived = archived
            activity.record(
                actor,
                target,
                "archived" if archived else "unarchived",
                before={"is_archived": not archived},
                after={"is_archived": archived},
            )
    session.flush()
    return project


def archive_project(session: Session, actor: Actor, project_id: str) -> Project:
    """Archives the project and its sub-projects."""
    return _set_archived(session, actor, project_id, True)


def unarchive_project(session: Session, actor: Actor, project_id: str) -> Project:
    """Restores the project and its sub-projects."""
    return _set_archived(session, actor, project_id, False)


def delete_project(session: Session, actor: Actor, project_id: str) -> None:
    """Deletes the project, its sub-projects and their tasks for good."""
    project = get_project(session, actor, project_id)
    if project.is_inbox:
        raise InvalidError("the Inbox cannot be deleted", field="project_id")
    for target in [*_descendants(session, project), project]:
        activity.record(actor, target, "deleted", before=activity.snapshot(target))
    session.delete(project)
    session.flush()


def resolve_project(session: Session, actor: Actor, ref: str) -> Project:
    """A project by id, or else by name (without case), as Claude may give either."""
    project = session.get(Project, ref)
    if project is not None and project.owner_id == actor.user_id:
        return project
    found = session.scalars(
        select(Project)
        .where(Project.owner_id == actor.user_id, func.lower(Project.name) == ref.strip().lower())
        .order_by(Project.is_archived, Project.id)
    ).first()
    if found is None:
        raise NotFoundError(
            f"project {ref!r} not found", field="project", expected="a project id or exact name"
        )
    return found
