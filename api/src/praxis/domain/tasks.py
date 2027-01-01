"""Tasks: creation, edition, completion and deletion, with their business rules.

Completing a recurring task moves it to its next date instead of closing it (PLA-02);
see `praxis.recurrence` for how that date is found.
"""

import re
from datetime import date, datetime, time, timedelta
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from praxis import recurrence
from praxis.db import utcnow
from praxis.domain import activity, labels, projects, sections, views
from praxis.domain.actor import Actor
from praxis.domain.common import check_timezone, clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import PRIORITY_DEFAULT, Reminder, Task

MAX_SUBTASK_DEPTH = 4
CONTENT_MAX = 1000
FIELDS = {
    "content",
    "description",
    "project_id",
    "section_id",
    "parent_id",
    "priority",
    "due_date",
    "due_time",
    "due_timezone",
    "recurrence_text",
    "recurrence_rule",
    "recurrence_from_completion",
    "recurrence_until",
    "deadline_date",
    "duration_minutes",
    "auto_reminder",
    "labels",
    "child_order",
}


REF = re.compile(r"T-?(\d{1,9})", re.IGNORECASE)


def ref_number(text: str) -> int | None:
    """The number of a short reference (T-42, t42), None for anything else."""
    found = REF.fullmatch(text.strip())
    return int(found[1]) if found else None


def find_task(session: Session, actor: Actor, task_id: str) -> Task | None:
    """The user's task with this id or short reference, in the trash or not."""
    number = ref_number(task_id)
    if number is not None:
        query = select(Task).where(Task.owner_id == actor.user_id, Task.number == number)
        return session.scalars(query).one_or_none()
    task = session.get(Task, task_id)
    return task if task is not None and task.owner_id == actor.user_id else None


def get_task(session: Session, actor: Actor, task_id: str) -> Task:
    task = find_task(session, actor, task_id)
    if task is None or task.deleted_at is not None:
        raise NotFoundError(f"task {task_id} not found", field="task_id")
    return task


def task_snapshot(task: Task) -> activity.Snapshot:
    return {**activity.snapshot(task), "labels": sorted(label.name for label in task.labels)}


def _subtasks(session: Session, task: Task) -> list[Task]:
    return list(
        session.scalars(select(Task).where(Task.parent_id == task.id, Task.deleted_at.is_(None)))
    )


def _descendants(session: Session, task: Task) -> list[Task]:
    found: list[Task] = []
    stack = _subtasks(session, task)
    while stack:
        child = stack.pop()
        found.append(child)
        stack.extend(_subtasks(session, child))
    return found


def with_descendants(session: Session, task: Task) -> list[Task]:
    return [task, *_descendants(session, task)]


def _ancestors(session: Session, task: Task) -> list[Task]:
    found: list[Task] = []
    while task.parent_id is not None:
        task = session.get_one(Task, task.parent_id)
        found.append(task)
    return found


def _height(session: Session, task: Task) -> int:
    return 1 + max((_height(session, child) for child in _subtasks(session, task)), default=0)


def _check(fields: dict[str, Any]) -> dict[str, Any]:
    unknown = set(fields) - FIELDS
    if unknown:
        raise InvalidError(
            f"unknown task field(s): {', '.join(sorted(unknown))}",
            field=sorted(unknown)[0],
            expected=", ".join(sorted(FIELDS)),
        )
    if "content" in fields:
        fields["content"] = clean_name(fields["content"], field="content", max_length=CONTENT_MAX)
    priority = fields.get("priority")
    if priority is not None and (
        not isinstance(priority, int) or isinstance(priority, bool) or not 1 <= priority <= 4
    ):
        raise InvalidError(
            "priority must be 1 (P1, most urgent) to 4 (P4)", field="priority", expected="1-4"
        )
    duration = fields.get("duration_minutes")
    if duration is not None and (not isinstance(duration, int) or duration <= 0):
        raise InvalidError(
            "duration must be a positive number of minutes", field="duration_minutes"
        )
    if fields.get("due_timezone") is not None:
        check_timezone(fields["due_timezone"], field="due_timezone")
    for key, kind in (
        ("due_date", date),
        ("recurrence_until", date),
        ("deadline_date", date),
        ("due_time", time),
    ):
        if fields.get(key) is not None and not isinstance(fields[key], kind):
            raise InvalidError(f"{key} has the wrong type", field=key, expected=kind.__name__)
    return fields


def _check_dates(task: Task) -> None:
    """Rules that span several fields, checked on the task as it will be saved."""
    if task.due_date is None:
        if task.due_time is not None:
            raise InvalidError(
                "a time needs a date", field="due_time", expected="also set due_date"
            )
        if task.recurrence_rule is not None:
            raise InvalidError(
                "a recurring task needs a first date", field="due_date", expected="a date"
            )
    if task.due_time is None:
        task.due_timezone = None
    if task.recurrence_rule is None:
        task.recurrence_text = None
        task.recurrence_start = None
        task.recurrence_from_completion = False
        task.recurrence_until = None


def _check_parent(session: Session, actor: Actor, task: Task | None, parent_id: str) -> Task:
    parent = get_task(session, actor, parent_id)
    if task is not None and (parent.id == task.id or parent in _descendants(session, task)):
        raise InvalidError("a task cannot be moved under itself", field="parent_id")
    height = 1 if task is None else _height(session, task)
    if len(_ancestors(session, parent)) + 1 + height > MAX_SUBTASK_DEPTH + 1:
        raise InvalidError(
            f"sub-tasks are limited to {MAX_SUBTASK_DEPTH} levels", field="parent_id"
        )
    return parent


def _apply(session: Session, actor: Actor, task: Task, fields: dict[str, Any]) -> None:
    label_names = fields.pop("labels", None)
    if "project_id" in fields and fields["project_id"] is None:
        fields["project_id"] = projects.get_inbox(session, actor).id
    if fields.get("project_id") is not None:
        project = projects.get_project(session, actor, fields["project_id"])
        if project.is_archived:
            raise InvalidError("the project is archived", field="project_id")
    if fields.get("section_id") is not None:
        section = sections.get_section(session, actor, fields["section_id"])
        if section.is_archived:
            raise InvalidError("the section is archived", field="section_id")
        if fields.get("project_id", section.project_id) != section.project_id:
            raise InvalidError(
                "the section belongs to another project",
                field="section_id",
                expected="a section of the task's project",
            )
        fields["project_id"] = section.project_id
    elif fields.get("project_id", task.project_id) != task.project_id:
        # A task moved to another project leaves its section.
        fields["section_id"] = None
    if fields.get("parent_id") is not None:
        parent = _check_parent(session, actor, task if task.id else None, fields["parent_id"])
        fields["parent_id"] = parent.id  # maybe given as a short reference
        fields["project_id"] = parent.project_id
        fields["section_id"] = parent.section_id
    if fields.get("recurrence_rule") is not None:
        try:
            fields["recurrence_rule"] = recurrence.normalize(fields["recurrence_rule"])
        except recurrence.RuleError as error:
            raise InvalidError(
                error.args[0], field="recurrence_rule", expected="an RRULE such as FREQ=WEEKLY"
            ) from None
        if fields["recurrence_rule"] != task.recurrence_rule:
            # A new series starts at the task's date; moving one occurrence keeps it.
            task.recurrence_start = None
    for key, value in fields.items():
        setattr(task, key, value)
    if task.recurrence_rule is not None and task.recurrence_start is None:
        task.recurrence_start = task.due_date
    if label_names is not None:
        task.labels = labels.ensure_labels(session, actor, label_names)
    _check_dates(task)


def _last_order(session: Session, task: Task) -> int:
    """The order of the last task beside this new one. Sharing it is enough to come after
    it: tasks of the same order go by creation date."""
    last = session.scalar(
        select(func.max(Task.child_order)).where(
            Task.owner_id == task.owner_id,
            Task.project_id == task.project_id,
            Task.section_id.is_not_distinct_from(task.section_id),
            Task.parent_id.is_not_distinct_from(task.parent_id),
            Task.deleted_at.is_(None),
        )
    )
    return last or 0


def create_task(
    session: Session, actor: Actor, content: str, *, new_id: str | None = None, **fields: Any
) -> Task:
    """Creates a task, last in its list unless `child_order` is given; without a project
    it goes to the Inbox (ORG-01). `new_id` is the id a device gave it offline."""
    fields = _check({"content": content, **fields})
    if fields.get("section_id") is None:
        fields.setdefault("project_id", None)
    fields.setdefault("priority", PRIORITY_DEFAULT)
    task = Task(owner_id=actor.user_id, labels=[])
    _apply(session, actor, task, fields)
    if task.child_order is None:
        task.child_order = _last_order(session, task)
    if actor.at is not None:
        task.created_at = actor.at
    session.add(task)
    if new_id is not None:
        # Not before: `_apply` takes a task with an id for one that exists.
        task.id = new_id
    session.flush()
    activity.record(actor, task, "created", after=task_snapshot(task))
    return task


def update_task(session: Session, actor: Actor, task_id: str, **fields: Any) -> Task:
    """Updates the given fields; a field set to None is cleared."""
    task = get_task(session, actor, task_id)
    fields = _check(fields)
    before, old_date = task_snapshot(task), task.due_date
    if "parent_id" in fields and fields["parent_id"] is None:
        fields.pop("parent_id")
        task.parent_id = None
    moved_away = fields.get("project_id", task.project_id) != task.project_id
    if moved_away and "parent_id" not in fields:
        # A sub-task moved to another project leaves its parent.
        task.parent_id = None
    _apply(session, actor, task, fields)
    if old_date is not None and task.due_date not in (None, old_date):
        _move_occurrence(session, task, old_date)
    # Sub-tasks always live in their parent's project and section.
    for child in _descendants(session, task):
        child.project_id = task.project_id
        child.section_id = task.section_id
    session.flush()
    old, new = activity.diff(before, task_snapshot(task))
    if new:
        activity.record(actor, task, "updated", before=old, after=new)
    return task


def _move_occurrence(session: Session, task: Task, old_date: date) -> None:
    """The reminders put off for an occurrence follow it when its date is changed by hand.
    Those of an occurrence already done stay behind, so that Undo brings them back."""
    session.execute(
        update(Reminder)
        .where(Reminder.task_id == task.id, Reminder.occurrence >= old_date)
        .values(occurrence=task.due_date)
    )


def _advance(session: Session, actor: Actor, task: Task, reset_subtasks: bool) -> bool:
    """Moves a recurring task to its next date; False when its series has ended."""
    rule, due = task.recurrence_rule, task.due_date
    if rule is None or due is None:  # pragma: no cover - a check constraint forbids it
        return False
    next_date = recurrence.next_due_date(
        rule,
        start=task.recurrence_start or due,
        due=due,
        done_on=views.today(session, actor),
        from_completion=task.recurrence_from_completion,
        until=task.recurrence_until,
    )
    if next_date is None:
        return False
    task.due_date = next_date
    activity.record(
        actor,
        task,
        "completed",
        before={"due_date": due.isoformat()},
        after={"due_date": next_date.isoformat()},
    )
    if reset_subtasks:
        for child in _descendants(session, task):
            if child.is_completed:
                child.is_completed = False
                child.completed_at = None
                # Done all the same, unlike a sub-task the user reopens.
                activity.record(actor, child, "reopened", after={"reset_by": task.id})
    return True


def complete_task(
    session: Session, actor: Actor, task_id: str, *, reset_subtasks: bool = False
) -> Task:
    """Completes the task and its open sub-tasks.

    A recurring task moves to its next date instead, and stays open with its
    sub-tasks as they are; `reset_subtasks` reopens its completed sub-tasks
    (PLA-02, "complete and reset sub-tasks"). Once the series has ended, the task
    is completed like any other.
    """
    task = get_task(session, actor, task_id)
    if (
        not task.is_completed
        and task.recurrence_rule is not None
        and _advance(session, actor, task, reset_subtasks)
    ):
        session.flush()
        return task
    now = actor.at or utcnow()
    for target in [task, *_descendants(session, task)]:
        if not target.is_completed:
            target.is_completed = True
            target.completed_at = now
            activity.record(actor, target, "completed")
    session.flush()
    return task


def reopen_task(session: Session, actor: Actor, task_id: str) -> Task:
    """Reopens the task, and its parents so that it shows up again."""
    task = get_task(session, actor, task_id)
    for target in [task, *_ancestors(session, task)]:
        if target.is_completed:
            target.is_completed = False
            target.completed_at = None
            activity.record(actor, target, "reopened")
    session.flush()
    return task


def delete_task(session: Session, actor: Actor, task_id: str) -> None:
    """Moves the task and its sub-tasks to the trash (kept 30 days)."""
    task = get_task(session, actor, task_id)
    now = utcnow()
    for target in [task, *_descendants(session, task)]:
        target.deleted_at = now
        activity.record(actor, target, "deleted", before=task_snapshot(target))
    session.flush()


def trashed_tasks(session: Session, actor: Actor) -> list[Task]:
    """Tasks in the trash, latest first; a sub-task deleted with its parent is left out."""
    deleted = list(
        session.scalars(
            select(Task)
            .where(Task.owner_id == actor.user_id, Task.deleted_at.is_not(None))
            .order_by(Task.deleted_at.desc(), Task.id)
        )
    )
    batches = {task.id: task.deleted_at for task in deleted}
    return [t for t in deleted if t.parent_id is None or batches.get(t.parent_id) != t.deleted_at]


def restore_task(session: Session, actor: Actor, task_id: str) -> Task:
    """Takes a task out of the trash, with the sub-tasks deleted along with it.

    A task whose parent is still in the trash comes back at the top of its project.
    """
    task = find_task(session, actor, task_id)
    if task is None or task.deleted_at is None:
        raise NotFoundError(f"task {task_id} not found in the trash", field="task_id")
    batch = task.deleted_at
    restored = [task]
    stack = [task]
    while stack:
        parent = stack.pop()
        children = session.scalars(
            select(Task).where(Task.parent_id == parent.id, Task.deleted_at == batch)
        )
        for child in children:
            restored.append(child)
            stack.append(child)
    if task.parent_id is not None:
        parent_task = session.get(Task, task.parent_id)
        if parent_task is None or parent_task.deleted_at is not None:
            task.parent_id = None
    for target in restored:
        target.deleted_at = None
        activity.record(actor, target, "restored", after=task_snapshot(target))
    session.flush()
    return task


class _Keep:
    """Marks an argument left out (None has a meaning of its own)."""


def move_task(
    session: Session,
    actor: Actor,
    task_id: str,
    *,
    parent_id: str | None,
    index: int,
    project_id: str | None = None,
    section_id: str | type[_Keep] | None = _Keep,
    after_id: str | type[_Keep] | None = _Keep,
) -> Task:
    """Puts the task at `index` among the open sub-tasks of `parent_id` (or among the
    top-level tasks of its project or section, or of `project_id` and `section_id`),
    and renumbers those siblings. `section_id` None takes it out of its section.
    With `after_id`, its place is after that sibling instead (None: first; one that is
    not there any more: last).

    Used by drag and drop (ORG-07); sub-tasks follow their parent.
    """
    task = get_task(session, actor, task_id)
    fields: dict[str, Any] = {}
    if parent_id != task.parent_id:
        fields["parent_id"] = parent_id
    if project_id is not None and parent_id is None and project_id != task.project_id:
        fields["project_id"] = project_id
    if section_id is not _Keep and parent_id is None and section_id != task.section_id:
        fields["section_id"] = section_id
    if fields:
        task = update_task(session, actor, task_id, **fields)
    siblings = list(
        session.scalars(
            select(Task)
            .where(
                Task.owner_id == actor.user_id,
                Task.project_id == task.project_id,
                Task.parent_id.is_(None)
                if task.parent_id is None
                else Task.parent_id == task.parent_id,
                Task.section_id.is_(None)
                if task.section_id is None
                else Task.section_id == task.section_id,
                Task.deleted_at.is_(None),
                Task.is_completed.is_(False),
                Task.id != task.id,
            )
            .order_by(Task.child_order, Task.created_at, Task.id)
        )
    )
    if after_id is not _Keep:
        places = {None: 0} | {sibling.id: place for place, sibling in enumerate(siblings, 1)}
        index = places.get(after_id, len(siblings))  # type: ignore[arg-type]
    siblings.insert(max(0, min(index, len(siblings))), task)
    for order, sibling in enumerate(siblings):
        sibling.child_order = order
    activity.record(actor, task, "moved", after=task_snapshot(task))
    session.flush()
    return task


def reschedule_overdue(session: Session, actor: Actor, day: date | None = None) -> list[Task]:
    """Moves every overdue open task to `day` (today by default), keeping its time
    (PLA-05). A recurring task keeps its series: only this occurrence moves.
    """
    zone = views.user_zone(session, actor)
    day = day or views.today(session, actor)
    moved = []
    for task in views.today_tasks(session, actor, day):
        local_day, _ = views.local_due(task, zone)
        if local_day is not None and local_day < day:
            moved.append(update_task(session, actor, task.id, due_date=day))
    return moved


TRASH_DAYS = 30
TRASH = timedelta(days=TRASH_DAYS)


def purge_trash(session: Session, now: datetime | None = None) -> int:
    """Deletes for good the tasks in the trash for more than 30 days, every user's
    (run by the worker); each deletion is logged with origin `system`."""
    limit = (now or utcnow()) - TRASH
    old = list(
        session.scalars(select(Task).where(Task.deleted_at.is_not(None), Task.deleted_at < limit))
    )
    gone = {task.id for task in old}
    for task in old:
        if task.parent_id in gone:
            continue  # deleted with its parent below
        actor = Actor(user_id=task.owner_id, origin="system", client="trash purge")
        activity.record(actor, task, "purged", before={"content": task.content})
        session.delete(task)
    session.flush()
    return len(old)
