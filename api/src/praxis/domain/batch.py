"""One change on many tasks at once (ORG-10), with what it takes to undo it."""

from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any, Literal

from sqlalchemy.orm import Session

from praxis.domain import tasks
from praxis.domain.actor import Actor
from praxis.models import Task

Action = Literal["update", "complete", "complete_and_reset", "reopen", "delete", "restore"]


@dataclass
class Operation:
    task_id: str
    action: Action = "update"
    changes: dict[str, Any] = field(default_factory=dict)
    add_labels: list[str] = field(default_factory=list)
    remove_labels: list[str] = field(default_factory=list)


def _state(task: Task) -> dict[str, Any]:
    fields = {key: getattr(task, key) for key in tasks.FIELDS - {"labels", "child_order"}}
    return {**fields, "labels": [label.name for label in task.labels]}


def _depth(session: Session, actor: Actor, operation: Operation) -> int:
    depth = 0
    task = tasks.find_task(session, actor, operation.task_id)
    while task is not None and task.parent_id is not None:
        depth += 1
        task = session.get(Task, task.parent_id)
    return depth


def _update(session: Session, actor: Actor, operation: Operation) -> list[Operation]:
    task = tasks.get_task(session, actor, operation.task_id)
    before = _state(task)
    changes = dict(operation.changes)
    if operation.add_labels or operation.remove_labels:
        removed = {name.casefold() for name in operation.remove_labels}
        names = [*changes.get("labels", before["labels"]), *operation.add_labels]
        changes["labels"] = [name for name in names if name.casefold() not in removed]
    after = _state(tasks.update_task(session, actor, task.id, **changes))
    old = {key: value for key, value in before.items() if after[key] != value}
    return [Operation(task.id, changes=old)] if old else []


def _complete(session: Session, actor: Actor, task_id: str, reset: bool) -> list[Operation]:
    task = tasks.get_task(session, actor, task_id)
    family = tasks.with_descendants(session, task)
    opened = [t for t in family if not t.is_completed]
    done = [t for t in family if t.is_completed]
    due_date = task.due_date
    tasks.complete_task(session, actor, task_id, reset_subtasks=reset)
    undo = [Operation(t.id, "reopen") for t in opened if t.is_completed]
    if task.due_date != due_date:  # a recurring task went to its next date
        undo.append(Operation(task_id, changes={"due_date": due_date}))
    undo += [Operation(t.id, "complete") for t in done if not t.is_completed]
    return undo


def run(session: Session, actor: Actor, operations: Iterable[Operation]) -> list[Operation]:
    """Runs the operations and returns those that undo them. An error stops everything:
    the caller must not commit.

    Parents go before their sub-tasks, whatever the order given: a sub-task moved to
    another project or deleted along with its parent stays under it.
    """
    undo: list[Operation] = []
    deleted: set[str] = set()
    for operation in sorted(operations, key=lambda o: _depth(session, actor, o)):
        found = tasks.find_task(session, actor, operation.task_id)
        task_id = found.id if found else operation.task_id
        if operation.action == "update":
            undo += _update(session, actor, operation)
        elif operation.action in ("complete", "complete_and_reset"):
            reset = operation.action == "complete_and_reset"
            undo += _complete(session, actor, task_id, reset)
        elif operation.action == "reopen":
            if tasks.get_task(session, actor, task_id).is_completed:
                tasks.reopen_task(session, actor, task_id)
                undo.append(Operation(task_id, "complete"))
        elif operation.action == "delete":
            if task_id in deleted:
                continue
            task = tasks.get_task(session, actor, task_id)
            deleted |= {t.id for t in tasks.with_descendants(session, task)}
            tasks.delete_task(session, actor, task_id)
            undo.append(Operation(task_id, "restore"))
        else:
            tasks.restore_task(session, actor, task_id)
            undo.append(Operation(task_id, "delete"))
    return undo
