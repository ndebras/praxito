"""MCP tools that change tasks (scope tasks:write), by batches of up to 50.

A batch is all or nothing: the first failing item is named and nothing is saved.
Every tool takes an optional idempotency key, so that a retried call is not applied
twice.
"""

from datetime import date, datetime, timedelta
from typing import Annotated, Any

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain import comments, projects, quick_add, reminders, sections, views
from praxis.domain import tasks as task_service
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.mcp import oauth
from praxis.mcp.common import MAX_BATCH, comment_json, each, object_names, task_json, write
from praxis.models import Task

IdempotencyKey = Annotated[
    str | None,
    Field(
        max_length=200,
        description="Any unique string; a retry with the same key is not applied twice",
    ),
]
TaskIds = Annotated[list[str], Field(min_length=1, max_length=MAX_BATCH, description="Task ids")]
Priority = Annotated[int | None, Field(ge=1, le=4, description="1 = p1 (most urgent) … 4 = p4")]
DuePhrase = Annotated[
    str | None,
    Field(
        description="Date, time or recurrence in English or French, e.g. 'tomorrow 15:00', "
        "'every monday', 'chaque 1er du mois'; an empty string removes the date"
    ),
]


class NewTask(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str | None = Field(
        None,
        max_length=2000,
        description="A quick add sentence ('pay the bill every 1st p2 #Home @admin'); "
        "the other fields override what it says",
    )
    content: str | None = Field(None, description="Title, when text is not given")
    description: Annotated[
        str | None,
        Field(description="Markdown: bold, italic, links, code, titles, lists, - [ ] boxes"),
    ] = None
    project: str | None = Field(None, description="Project id or exact name; Inbox if absent")
    section: str | None = Field(None, description="Section id or exact name in that project")
    parent_id: str | None = Field(None, description="Create as a sub-task of this task")
    priority: Priority = None
    due: DuePhrase = None
    labels: list[str] | None = Field(None, description="Label names; missing ones are created")
    deadline: date | None = None
    duration_minutes: int | None = Field(None, gt=0)


class TaskChange(BaseModel):
    """Only the fields given are changed; null clears a field."""

    model_config = ConfigDict(extra="forbid")

    id: str
    content: str | None = None
    description: Annotated[
        str | None,
        Field(description="Markdown: bold, italic, links, code, titles, lists, - [ ] boxes"),
    ] = None
    priority: Priority = None
    due: DuePhrase = None
    labels: list[str] | None = Field(None, description="Replaces the labels")
    deadline: date | None = None
    duration_minutes: int | None = Field(None, gt=0)
    auto_reminder: bool = Field(
        True, description="False: no automatic reminder before this task's time"
    )


def _names(session: Session, actor: Actor) -> dict[str, str]:
    return object_names(session, actor)


def _fields(session: Session, actor: Actor, item: NewTask | TaskChange) -> dict[str, Any]:
    """Tool fields → task fields; only the fields the client gave."""
    given = item.model_fields_set
    fields: dict[str, Any] = {}
    for key in (
        "content",
        "description",
        "priority",
        "labels",
        "duration_minutes",
        "auto_reminder",
    ):
        if key in given:
            fields[key] = getattr(item, key)
    if "description" in fields and fields["description"] is None:
        fields["description"] = ""
    if "deadline" in given:
        fields["deadline_date"] = item.deadline
    if "due" in given:
        fields.update(quick_add.parse_due(session, actor, item.due or ""))
    return fields


def _result(session: Session, actor: Actor, changed: list[Task]) -> dict[str, Any]:
    zone = views.user_zone(session, actor)
    names = _names(session, actor)
    return {"tasks": [task_json(task, names, zone) for task in changed]}


def add_tasks(
    tasks: Annotated[list[NewTask], Field(min_length=1, max_length=MAX_BATCH)],
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Creates tasks. Each one is a quick add sentence (text) or explicit fields, or both.
    Without a project, tasks go to the Inbox. Times without a zone follow the device.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        created: list[Task] = []

        def add(item: NewTask) -> None:
            fields = _fields(session, actor, item)
            if item.project is not None:
                fields["project_id"] = projects.resolve_project(session, actor, item.project).id
            if item.section is not None:
                fields["section_id"] = sections.resolve_section(
                    session, actor, item.section, fields.get("project_id")
                ).id
                fields.pop("project_id", None)
            if item.parent_id is not None:
                fields["parent_id"] = item.parent_id
            if item.text:
                task = quick_add.create_task(session, actor, item.text)
                if fields:
                    task = task_service.update_task(session, actor, task.id, **fields)
            else:
                content = fields.pop("content", None)
                if not content:
                    raise InvalidError(
                        "a task needs text or content", field="content", expected="a title"
                    )
                task = task_service.create_task(session, actor, content, **fields)
            created.append(task)

        each(tasks, add)
        return f"Created {len(created)} task(s).", _result(session, actor, created)

    return write(oauth.SCOPE_WRITE, "add_tasks", idempotency_key, change)


def update_tasks(
    changes: Annotated[list[TaskChange], Field(min_length=1, max_length=MAX_BATCH)],
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Changes fields of tasks: title, description, priority, date or recurrence (due),
    labels, deadline, duration. Use move_tasks to change project or parent.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        updated: list[Task] = []

        def apply(item: TaskChange) -> None:
            updated.append(
                task_service.update_task(session, actor, item.id, **_fields(session, actor, item))
            )

        each(changes, apply)
        return f"Updated {len(updated)} task(s).", _result(session, actor, updated)

    return write(oauth.SCOPE_WRITE, "update_tasks", idempotency_key, change)


def complete_tasks(
    ids: TaskIds,
    reset_subtasks: Annotated[
        bool, Field(description="For recurring tasks: reopen their completed sub-tasks")
    ] = False,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Completes tasks and their sub-tasks. A recurring task moves to its next date
    instead and stays open; the answer shows that date.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        done: list[Task] = []

        def apply(task_id: str) -> None:
            done.append(
                task_service.complete_task(session, actor, task_id, reset_subtasks=reset_subtasks)
            )

        each(ids, apply)
        moved = sum(1 for task in done if not task.is_completed)
        summary = f"Completed {len(done) - moved} task(s)"
        summary += f", moved {moved} recurring task(s) to their next date." if moved else "."
        return summary, _result(session, actor, done)

    return write(oauth.SCOPE_WRITE, "complete_tasks", idempotency_key, change)


def reopen_tasks(ids: TaskIds, idempotency_key: IdempotencyKey = None) -> CallToolResult:
    """Reopens completed tasks (and their parents, so that they show up again)."""

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        reopened: list[Task] = []
        each(
            ids, lambda task_id: reopened.append(task_service.reopen_task(session, actor, task_id))
        )
        return f"Reopened {len(reopened)} task(s).", _result(session, actor, reopened)

    return write(oauth.SCOPE_WRITE, "reopen_tasks", idempotency_key, change)


def move_tasks(
    ids: TaskIds,
    project: Annotated[str | None, Field(description="Target project id or exact name")] = None,
    section: Annotated[
        str | None,
        Field(description="Target section id or exact name; an empty string leaves the section"),
    ] = None,
    parent_id: Annotated[
        str | None, Field(description="Make them sub-tasks of this task (its project wins)")
    ] = None,
    to_top_level: Annotated[bool, Field(description="Take them out of their parent")] = False,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Moves tasks to another project or section, under another task, or back to the
    top level. Sub-tasks follow their parent.
    """
    if project is None and section is None and parent_id is None and not to_top_level:
        raise ToolError("give project, section, parent_id or to_top_level")

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        moved: list[Task] = []
        target = projects.resolve_project(session, actor, project).id if project else None
        target_section = (
            sections.resolve_section(session, actor, section, target).id if section else None
        )

        def apply(task_id: str) -> None:
            fields: dict[str, Any] = {}
            if target_section is not None:
                fields["section_id"] = target_section
            elif section == "":
                fields["section_id"] = None
            if target is not None:
                fields["project_id"] = target
            if parent_id is not None:
                fields["parent_id"] = parent_id
            elif to_top_level:
                fields["parent_id"] = None
            moved.append(task_service.update_task(session, actor, task_id, **fields))

        each(ids, apply)
        return f"Moved {len(moved)} task(s).", _result(session, actor, moved)

    return write(oauth.SCOPE_WRITE, "move_tasks", idempotency_key, change)


def reschedule_tasks(
    ids: Annotated[
        list[str] | None,
        Field(max_length=MAX_BATCH, description="Task ids; leave out with all_overdue"),
    ] = None,
    due: Annotated[
        str,
        Field(
            description="New date and time, e.g. 'today', 'next monday 9:00', '15/01'; "
            "an empty string removes the date"
        ),
    ] = "today",
    all_overdue: Annotated[
        bool, Field(description="Reschedule every overdue task instead of the given ids")
    ] = False,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Gives tasks a new date. A recurring task keeps its recurrence: only this
    occurrence moves, unless the phrase is itself a recurrence. With all_overdue,
    every overdue task moves (to today unless due says otherwise), keeping its time.
    """
    if not ids and not all_overdue:
        raise ToolError("give ids or all_overdue")

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        fields = quick_add.parse_due(session, actor, due)
        targets = list(ids or [])
        if all_overdue:
            today = views.today(session, actor)
            zone = views.user_zone(session, actor)
            targets = [
                t.id
                for t in views.today_tasks(session, actor, today)
                if (views.local_due(t, zone)[0] or today) < today
            ]
        moved: list[Task] = []

        def apply(task_id: str) -> None:
            task = task_service.get_task(session, actor, task_id)
            new = dict(fields)
            if new["recurrence_rule"] is None and new["due_date"] is not None:
                # Keep the series: only the occurrence's date and time change.
                new = {"due_date": new["due_date"], "due_time": new["due_time"]}
                if task.due_time is not None and new["due_time"] is None:
                    new.pop("due_time")
            moved.append(task_service.update_task(session, actor, task.id, **new))

        each(targets, apply)
        return f"Rescheduled {len(moved)} task(s).", _result(session, actor, moved)

    return write(oauth.SCOPE_WRITE, "reschedule_tasks", idempotency_key, change)


def _moment(session: Session, actor: Actor, phrase: str) -> datetime:
    """A phrase such as "tomorrow 9:00" as an instant."""
    fields = quick_add.parse_due(session, actor, phrase)
    if fields["due_time"] is None or fields["recurrence_rule"] is not None:
        raise InvalidError(
            f"{phrase!r} is not one moment",
            field="at",
            expected="a date and time, e.g. 'tomorrow 9:00'",
        )
    zone = views.user_zone(session, actor)
    return datetime.combine(fields["due_date"], fields["due_time"], zone)


def add_reminder(
    task_id: Annotated[str, Field(description="Task id")],
    at: Annotated[
        str | None,
        Field(description="When, as a date and time phrase: 'tomorrow 9:00', 'friday 18:30'"),
    ] = None,
    minutes_before: Annotated[
        int | None,
        Field(ge=0, le=7 * 24 * 60, description="Minutes before the task's time (0: at it)"),
    ] = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Adds a reminder to a task: at a moment, or some minutes before the task's time
    (the task needs a time; for a recurring task it comes back at each occurrence).
    Reminders arrive as notifications on the user's devices, and by email if set up.
    Remove one with delete_object type=reminder.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        remind_at = _moment(session, actor, at) if at is not None else None
        reminder = reminders.add_reminder(
            session, actor, task_id, remind_at=remind_at, minutes_before=minutes_before
        )
        task = task_service.get_task(session, actor, task_id)
        zone = views.user_zone(session, actor)
        when = (
            f"{reminder.remind_at.astimezone(zone):%a %d/%m %H:%M}"
            if reminder.remind_at
            else f"{reminder.minutes_before} min before"
        )
        data = {"id": reminder.id, "task": task.content, "when": when}
        return f"Reminder set for {task.content!r}: {when}.", data

    return write(oauth.SCOPE_WRITE, "add_reminder", idempotency_key, change)


def postpone_reminder(
    task_id: Annotated[str, Field(description="Task id")],
    at: Annotated[
        str | None,
        Field(description="Until when, as a date and time phrase: 'today 18:00', 'friday 9:00'"),
    ] = None,
    minutes: Annotated[
        int | None,
        Field(ge=1, le=reminders.MAX_MINUTES_BEFORE, description="Minutes from now"),
    ] = None,
    reminder_id: Annotated[
        str | None,
        Field(description="Id given by get_task; by default the last to go off, else the next"),
    ] = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Puts a reminder of a task off, until a moment or for some minutes from now; the task
    keeps its date. A reminder set some minutes before the task, or the automatic one, is
    skipped this time only and comes back at the next occurrence.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        if (at is None) == (minutes is None):
            raise InvalidError("give either at or minutes", field="at", expected="at or minutes")
        if at is not None:
            until = _moment(session, actor, at)
        else:
            until = utcnow() + timedelta(minutes=minutes or 0)
        task = task_service.get_task(session, actor, task_id)
        ref = reminder_id
        if ref is None:
            meant = reminders.one_to_postpone(session, actor, task)
            if meant is None:
                raise InvalidError(
                    "the task has no reminder: add one with add_reminder", field="task_id"
                )
            ref = meant.reminder.id if meant.reminder else None
        reminder = reminders.postpone(session, actor, task.id, until, reminder_id=ref)
        zone = views.user_zone(session, actor)
        when = f"{until.astimezone(zone):%a %d/%m %H:%M}"
        data = {"id": reminder.id, "task": task.content, "when": when}
        return f"Reminder of {task.content!r} put off until {when}.", data

    return write(oauth.SCOPE_WRITE, "postpone_reminder", idempotency_key, change)


def add_comment(
    text: Annotated[str, Field(max_length=comments.CONTENT_MAX, description="Markdown")],
    task_id: Annotated[str | None, Field(description="Task id")] = None,
    project: Annotated[
        str | None, Field(description="Project id or exact name, instead of a task")
    ] = None,
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Adds a comment to a task, or to a project. Use it to keep notes, decisions or
    progress next to a task without changing its description.
    Remove one with delete_object type=comment.
    """

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        project_id = projects.resolve_project(session, actor, project).id if project else None
        comment = comments.add_comment(session, actor, text, task_id=task_id, project_id=project_id)
        target = (
            task_service.get_task(session, actor, task_id).content
            if task_id
            else projects.get_project(session, actor, project_id or "").name
        )
        data = comment_json(comment, views.user_zone(session, actor)) | {"on": target}
        return f"Comment added to {target!r}.", data

    return write(oauth.SCOPE_WRITE, "add_comment", idempotency_key, change)
