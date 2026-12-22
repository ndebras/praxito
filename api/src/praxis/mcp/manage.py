"""MCP tools for projects and labels (tasks:write) and for deletions (tasks:delete)."""

from typing import Annotated, Any, Literal

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult
from pydantic import Field
from sqlalchemy.orm import Session

from praxis.domain import (
    comments,
    filters,
    labels,
    projects,
    quick_add,
    reminders,
    sections,
    templates,
)
from praxis.domain import tasks as task_service
from praxis.domain.actor import Actor
from praxis.mcp import oauth
from praxis.mcp.common import (
    each,
    filter_json,
    label_json,
    project_json,
    section_json,
    write,
)
from praxis.mcp.write import IdempotencyKey, TaskIds

Name = Annotated[str | None, Field(description="New name (required to create)")]
Color = Annotated[str | None, Field(description="Color name, such as red, blue or grey")]


def manage_project(
    action: Literal["create", "update", "archive", "unarchive"],
    project: Annotated[
        str | None, Field(description="Project id or exact name (not for create)")
    ] = None,
    name: Name = None,
    description: str | None = None,
    color: Color = None,
    icon: str | None = None,
    parent: Annotated[
        str | None,
        Field(description="Parent project id or name; an empty string moves it to the top"),
    ] = None,
    favorite: bool | None = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Creates, changes, archives or restores a project. Sub-projects go 3 levels deep;
    archiving a project archives its sub-projects. Use delete_object to delete one.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        fields: dict[str, Any] = {}
        for key, value in (("description", description), ("color", color), ("icon", icon)):
            if value is not None:
                fields[key] = value
        if favorite is not None:
            fields["is_favorite"] = favorite
        if parent is not None:
            fields["parent_id"] = (
                projects.resolve_project(session, actor, parent).id if parent else None
            )
        if action == "create":
            if not name:
                raise ToolError("give the name of the new project")
            done = projects.create_project(session, actor, name, **fields)
            return f"Created project {done.name!r}.", project_json(done)
        if not project:
            raise ToolError(f"give the project to {action}")
        target = projects.resolve_project(session, actor, project)
        if action == "update":
            if name is not None:
                fields["name"] = name
            done = projects.update_project(session, actor, target.id, **fields)
        elif action == "archive":
            done = projects.archive_project(session, actor, target.id)
        else:
            done = projects.unarchive_project(session, actor, target.id)
        verb = {"update": "Updated", "archive": "Archived", "unarchive": "Restored"}[action]
        return f"{verb} project {done.name!r}.", project_json(done)

    return write(oauth.SCOPE_WRITE, "manage_project", idempotency_key, change)


def instantiate_template(
    template: Annotated[str, Field(description="Template id or exact name")],
    name: Annotated[
        str | None, Field(description="Name of the new project; the template's by default")
    ] = None,
    start: Annotated[
        str | None,
        Field(
            description="Day the project starts, e.g. 'next monday' or '15/01' (today by "
            "default): the template's earliest date falls on it, the others follow"
        ),
    ] = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Creates a project from a template, with its sections, tasks, sub-tasks, labels,
    recurrences and reminders. find_templates lists the templates."""

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        found = templates.resolve_template(session, actor, template)
        day = quick_add.parse_due(session, actor, start)["due_date"] if start else None
        done = templates.instantiate(session, actor, found.id, name=name, start_date=day)
        summary = f"Created project {done.name!r} from the template {found.name!r}."
        return summary, project_json(done) | {"tasks": templates.task_count(found)}

    return write(oauth.SCOPE_WRITE, "instantiate_template", idempotency_key, change)


def manage_label(
    action: Literal["create", "update"],
    label: Annotated[str | None, Field(description="Label id or name (for update)")] = None,
    name: Name = None,
    color: Color = None,
    favorite: bool | None = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Creates or changes a label (one word, no @). Tasks get labels through add_tasks
    and update_tasks, which also create missing labels. Use delete_object to delete one.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        fields: dict[str, Any] = {}
        if color is not None:
            fields["color"] = color
        if favorite is not None:
            fields["is_favorite"] = favorite
        if action == "create":
            if not name:
                raise ToolError("give the name of the new label")
            done = labels.create_label(session, actor, name, **fields)
            return f"Created label {done.name!r}.", label_json(done)
        if not label:
            raise ToolError("give the label to update")
        if name is not None:
            fields["name"] = name
        target = labels.resolve_label(session, actor, label)
        done = labels.update_label(session, actor, target.id, **fields)
        return f"Updated label {done.name!r}.", label_json(done)

    return write(oauth.SCOPE_WRITE, "manage_label", idempotency_key, change)


def manage_filter(
    action: Literal["create", "update"],
    filter: Annotated[str | None, Field(description="Filter id or name (for update)")] = None,
    name: Name = None,
    query: Annotated[
        str | None,
        Field(max_length=1000, description="The filter query (see run_filter); required to create"),
    ] = None,
    color: Color = None,
    favorite: bool | None = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Saves a filter query under a name, or changes one. The query is checked first:
    an invalid one is refused with its cause and position. Try it with run_filter.
    Use delete_object to delete one.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        fields: dict[str, Any] = {}
        if color is not None:
            fields["color"] = color
        if favorite is not None:
            fields["is_favorite"] = favorite
        if action == "create":
            if not name or not query:
                raise ToolError("give the name and the query of the new filter")
            done = filters.create_filter(session, actor, name, query, **fields)
            return f"Saved filter {done.name!r}.", filter_json(done)
        if not filter:
            raise ToolError("give the filter to update")
        if name is not None:
            fields["name"] = name
        if query is not None:
            fields["query"] = query
        target = filters.resolve_filter(session, actor, filter)
        done = filters.update_filter(session, actor, target.id, **fields)
        return f"Updated filter {done.name!r}.", filter_json(done)

    return write(oauth.SCOPE_WRITE, "manage_filter", idempotency_key, change)


VERBS = {"update": "Updated", "move": "Moved", "archive": "Archived", "unarchive": "Restored"}


def manage_section(
    action: Literal["create", "update", "move", "archive", "unarchive"],
    section: Annotated[
        str | None, Field(description="Section id or exact name (not for create)")
    ] = None,
    project: Annotated[
        str | None, Field(description="Project id or exact name (required to create)")
    ] = None,
    name: Name = None,
    description: str | None = None,
    position: Annotated[
        int | None, Field(ge=0, description="For move: new position among the sections, from 0")
    ] = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Creates, renames, reorders, archives or restores a section of a project.
    Archiving hides the section's tasks. Use delete_object to delete one.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        fields: dict[str, Any] = {}
        if description is not None:
            fields["description"] = description
        project_id = projects.resolve_project(session, actor, project).id if project else None
        if action == "create":
            if not name or project_id is None:
                raise ToolError("give the project and the name of the new section")
            done = sections.create_section(session, actor, project_id, name, **fields)
            return f"Created section {done.name!r}.", section_json(done)
        if not section:
            raise ToolError(f"give the section to {action}")
        target = sections.resolve_section(session, actor, section, project_id)
        if action == "update":
            if name is not None:
                fields["name"] = name
            done = sections.update_section(session, actor, target.id, **fields)
        elif action == "move":
            if position is None:
                raise ToolError("give the new position")
            done = sections.move_section(session, actor, target.id, position)
        else:
            done = sections.set_archived(session, actor, target.id, action == "archive")
        verb = {
            "update": "Updated",
            "move": "Moved",
            "archive": "Archived",
            "unarchive": "Restored",
        }
        return f"{verb[action]} section {done.name!r}.", section_json(done)

    return write(oauth.SCOPE_WRITE, "manage_section", idempotency_key, change)


def delete_tasks(ids: TaskIds, idempotency_key: IdempotencyKey = None) -> CallToolResult:
    """Moves tasks and their sub-tasks to the trash, where they stay 30 days.
    Confirm with the user before deleting.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        titles: list[str] = []

        def apply(task_id: str) -> None:
            titles.append(task_service.get_task(session, actor, task_id).content)
            task_service.delete_task(session, actor, task_id)

        each(ids, apply)
        return f"Moved {len(titles)} task(s) to the trash.", {"deleted": titles}

    return write(oauth.SCOPE_DELETE, "delete_tasks", idempotency_key, change)


def delete_object(
    type: Literal["project", "section", "label", "filter", "reminder", "comment"],
    ref: Annotated[str, Field(description="Id or exact name")],
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Deletes a project for good, with its sub-projects and all their tasks; a section
    (its tasks go to the trash); a label (its tasks keep existing without it); a
    saved filter; or a reminder or a comment (by id).
    This cannot be undone: confirm with the user first, and prefer archiving.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        if type == "section":
            section = sections.resolve_section(session, actor, ref)
            name = section.name
            count = sections.delete_section(session, actor, section.id)
            return (
                f"Deleted section {name!r}; {count} task(s) moved to the trash.",
                {"deleted": {"type": type, "name": name, "tasks_trashed": count}},
            )
        if type == "project":
            project = projects.resolve_project(session, actor, ref)
            name = project.name
            projects.delete_project(session, actor, project.id)
        elif type == "reminder":
            reminders.delete_reminder(session, actor, ref)
            name = ref
        elif type == "comment":
            comments.delete_comment(session, actor, ref)
            name = ref
        elif type == "filter":
            saved = filters.resolve_filter(session, actor, ref)
            name = saved.name
            filters.delete_filter(session, actor, saved.id)
        else:
            label = labels.resolve_label(session, actor, ref)
            name = label.name
            labels.delete_label(session, actor, label.id)
        return f"Deleted {type} {name!r}.", {"deleted": {"type": type, "name": name}}

    return write(oauth.SCOPE_DELETE, "delete_object", idempotency_key, change)
