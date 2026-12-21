from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskIn, TaskOut, TaskPatch, patch_fields
from praxis.domain import batch, tasks

router = APIRouter(prefix="/tasks", tags=["tasks"])

NULLABLE = {
    "project_id",
    "section_id",
    "parent_id",
    "due_date",
    "due_time",
    "due_timezone",
    "recurrence_text",
    "recurrence_rule",
    "recurrence_until",
    "deadline_date",
    "duration_minutes",
}


@router.post("", status_code=status.HTTP_201_CREATED)
def create_task(body: TaskIn, actor: CurrentActor, db: Db) -> TaskOut:
    """Creates a task; without a project it goes to the Inbox."""
    fields = body.model_dump(exclude_none=True)
    task = tasks.create_task(db, actor, fields.pop("content"), **fields)
    db.commit()
    return TaskOut.of(task)


class TaskOperation(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task_id: str
    action: batch.Action = "update"
    changes: TaskPatch | None = Field(
        None, description="For `update`, as in PATCH /tasks/{task_id}"
    )
    add_labels: list[str] = Field(default_factory=list, description="For `update`")
    remove_labels: list[str] = Field(default_factory=list, description="For `update`")


class TaskBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    operations: list[TaskOperation] = Field(min_length=1, max_length=1000)


class TaskBatchOut(BaseModel):
    undo: list[TaskOperation] = Field(description="Send them as `operations` to undo the batch")


@router.post("/batch", response_model_exclude_unset=True)
def change_tasks(body: TaskBatch, actor: CurrentActor, db: Db) -> TaskBatchOut:
    """Changes, completes, deletes… many tasks at once: all of them, or none on an error."""
    operations = [
        batch.Operation(
            task_id=o.task_id,
            action=o.action,
            changes=patch_fields(o.changes, nullable=NULLABLE) if o.changes else {},
            add_labels=o.add_labels,
            remove_labels=o.remove_labels,
        )
        for o in body.operations
    ]
    undo = batch.run(db, actor, operations)
    db.commit()
    # Only what each operation needs: a null in `changes` clears a field.
    undone = [
        {"task_id": o.task_id, "action": o.action, **({"changes": o.changes} if o.changes else {})}
        for o in undo
    ]
    return TaskBatchOut.model_validate({"undo": undone})


@router.get("/{task_id}")
def get_task(task_id: str, actor: CurrentActor, db: Db) -> TaskOut:
    return TaskOut.many(db, [tasks.get_task(db, actor, task_id)])[0]


@router.patch("/{task_id}")
def update_task(task_id: str, body: TaskPatch, actor: CurrentActor, db: Db) -> TaskOut:
    """Updates the fields sent; null clears a date, a time, a recurrence…"""
    task = tasks.update_task(db, actor, task_id, **patch_fields(body, nullable=NULLABLE))
    db.commit()
    return TaskOut.of(task)


@router.post("/{task_id}/complete")
def complete_task(
    task_id: str, actor: CurrentActor, db: Db, reset_subtasks: bool = False
) -> TaskOut:
    """Completes the task; a recurring task moves to its next date instead.

    With `reset_subtasks`, the completed sub-tasks of a recurring task are reopened.
    """
    task = tasks.complete_task(db, actor, task_id, reset_subtasks=reset_subtasks)
    db.commit()
    return TaskOut.of(task)


@router.post("/{task_id}/reopen")
def reopen_task(task_id: str, actor: CurrentActor, db: Db) -> TaskOut:
    task = tasks.reopen_task(db, actor, task_id)
    db.commit()
    return TaskOut.of(task)


class TaskMove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    parent_id: str | None = Field(description="New parent task, or null for the top level")
    index: int = Field(ge=0, description="Position among the new siblings, from 0")
    project_id: str | None = Field(
        None, description="Project for a top-level task; a sub-task follows its parent"
    )
    section_id: str | None = Field(
        None, description="Section for a top-level task; null takes it out of its section"
    )


@router.post("/{task_id}/move")
def move_task(task_id: str, body: TaskMove, actor: CurrentActor, db: Db) -> TaskOut:
    """Moves the task in its list (drag and drop): new parent and position."""
    extra = {"section_id": body.section_id} if "section_id" in body.model_fields_set else {}
    task = tasks.move_task(
        db,
        actor,
        task_id,
        parent_id=body.parent_id,
        index=body.index,
        project_id=body.project_id,
        **extra,
    )
    db.commit()
    return TaskOut.of(task)


@router.post("/{task_id}/restore")
def restore_task(task_id: str, actor: CurrentActor, db: Db) -> TaskOut:
    """Takes the task, and the sub-tasks deleted with it, out of the trash."""
    task = tasks.restore_task(db, actor, task_id)
    db.commit()
    return TaskOut.of(task)


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_task(task_id: str, actor: CurrentActor, db: Db) -> None:
    """Moves the task and its sub-tasks to the trash."""
    tasks.delete_task(db, actor, task_id)
    db.commit()
