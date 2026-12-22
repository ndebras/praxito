"""Request and response bodies. Dates are ISO 8601; times are local HH:MM."""

from collections.abc import Sequence
from datetime import date, datetime, time
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from praxis.domain import comments, views
from praxis.domain.errors import InvalidError
from praxis.models import Task

Priority = Annotated[int, Field(ge=1, le=4, description="1 = P1 (most urgent) … 4 = P4")]


class ProjectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    description: str | None = None
    color: str | None = None
    icon: str | None = None
    parent_id: str | None = None
    is_favorite: bool | None = None
    view_style: str | None = None


class ProjectPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    description: str | None = None
    color: str | None = None
    icon: str | None = None
    parent_id: str | None = None
    is_favorite: bool | None = None
    view_style: str | None = None


class ProjectOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str
    color: str
    icon: str | None
    parent_id: str | None
    child_order: int
    is_inbox: bool
    is_favorite: bool
    is_archived: bool
    view_style: str


class SectionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    name: str
    description: str | None = None


class SectionPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    description: str | None = None


class SectionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    name: str
    description: str
    section_order: int
    is_archived: bool


class LabelIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    color: str | None = None
    is_favorite: bool | None = None


class LabelPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    color: str | None = None
    is_favorite: bool | None = None
    item_order: int | None = None


class LabelOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    color: str
    item_order: int
    is_favorite: bool


class TaskFields(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str | None = None
    project_id: str | None = None
    section_id: str | None = Field(None, description="A section of the task's project")
    parent_id: str | None = None
    priority: Priority | None = None
    due_date: date | None = None
    due_time: time | None = None
    due_timezone: str | None = Field(
        None, description="IANA zone for a fixed time; null for a floating time"
    )
    recurrence_text: str | None = None
    recurrence_rule: str | None = None
    recurrence_from_completion: bool | None = None
    recurrence_until: date | None = None
    deadline_date: date | None = None
    duration_minutes: int | None = None
    auto_reminder: bool | None = Field(
        None, description="False: no automatic reminder for this task"
    )
    labels: list[str] | None = Field(None, description="Label names, created when missing")
    child_order: int | None = None


class TaskIn(TaskFields):
    content: str


class TaskPatch(TaskFields):
    content: str | None = None


class SubtaskCount(BaseModel):
    completed: int
    total: int


class TaskOut(BaseModel):
    id: str
    ref: str = Field(description="Short reference (T-42), accepted wherever a task id is")
    content: str
    description: str
    project_id: str
    section_id: str | None
    parent_id: str | None
    child_order: int
    priority: int
    due_date: date | None
    due_time: time | None
    due_timezone: str | None
    recurrence_text: str | None
    recurrence_rule: str | None
    recurrence_start: date | None
    recurrence_from_completion: bool
    recurrence_until: date | None
    deadline_date: date | None
    duration_minutes: int | None
    auto_reminder: bool = Field(
        description="Whether the automatic reminder of the settings applies, if the task has a time"
    )
    auto_sent_for: datetime | None = Field(
        description="The moment the automatic reminder last went off, or was put off, for"
    )
    labels: list[str]
    is_completed: bool
    completed_at: datetime | None
    deleted_at: datetime | None = Field(None, description="Set while the task is in the trash")
    created_at: datetime
    updated_at: datetime
    subtasks: SubtaskCount | None = Field(
        None, description="Direct sub-tasks, given in task lists when there are some"
    )
    parent_content: str | None = Field(
        None, description="Title of the parent task, given in task lists for sub-tasks"
    )
    comment_count: int = Field(0, description="Given in task lists and by GET /tasks/{id}")

    @classmethod
    def of(
        cls,
        task: Task,
        subtasks: tuple[int, int] | None = None,
        parent_content: str | None = None,
        comment_count: int = 0,
    ) -> "TaskOut":
        return cls(
            id=task.id,
            ref=task.ref,
            content=task.content,
            description=task.description,
            project_id=task.project_id,
            section_id=task.section_id,
            parent_id=task.parent_id,
            child_order=task.child_order,
            priority=task.priority,
            due_date=task.due_date,
            due_time=task.due_time,
            due_timezone=task.due_timezone,
            recurrence_text=task.recurrence_text,
            recurrence_rule=task.recurrence_rule,
            recurrence_start=task.recurrence_start,
            recurrence_from_completion=task.recurrence_from_completion,
            recurrence_until=task.recurrence_until,
            deadline_date=task.deadline_date,
            duration_minutes=task.duration_minutes,
            auto_reminder=task.auto_reminder,
            auto_sent_for=task.auto_sent_for,
            labels=sorted(label.name for label in task.labels),
            is_completed=task.is_completed,
            completed_at=task.completed_at,
            deleted_at=task.deleted_at,
            created_at=task.created_at,
            updated_at=task.updated_at,
            subtasks=SubtaskCount(completed=subtasks[0], total=subtasks[1]) if subtasks else None,
            parent_content=parent_content,
            comment_count=comment_count,
        )

    @classmethod
    def many(cls, session: Session, tasks: Sequence[Task]) -> list["TaskOut"]:
        """Tasks with their sub-task (ORG-04) and comment counters and their parent's
        title, in three queries."""
        ids = [task.id for task in tasks]
        counts = views.subtask_counts(session, ids)
        commented = comments.comment_counts(session, ids)
        parents = views.parent_contents(
            session, [task.parent_id for task in tasks if task.parent_id]
        )
        return [
            cls.of(
                task,
                counts.get(task.id),
                parents.get(task.parent_id or ""),
                commented.get(task.id, 0),
            )
            for task in tasks
        ]


def patch_fields(body: BaseModel, nullable: set[str]) -> dict[str, Any]:
    """The fields sent in a PATCH; null clears a field, and only nullable ones."""
    fields = body.model_dump(exclude_unset=True)
    for key, value in fields.items():
        if value is None and key not in nullable:
            raise InvalidError(f"{key} cannot be null", field=key, expected="a value")
    return fields
