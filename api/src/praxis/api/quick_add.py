from datetime import date, time

from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import ChangeId, CurrentActor, Db
from praxis.api.schemas import TaskOut
from praxis.domain import offline, quick_add, sections

router = APIRouter(prefix="/quick-add", tags=["quick add"])


class QuickAddIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(description="The sentence, in English or French", max_length=2000)
    parse_dates: bool = Field(True, description="False keeps dates and times in the title")
    ignored: list[tuple[int, int]] = Field(
        default_factory=list,
        description="[start, end) spans the user un-highlighted: they stay in the title",
    )
    today: date | None = Field(None, description="Reference day; today in the user's zone")
    project_id: str | None = Field(
        None, description="Project used when the sentence names none (Inbox otherwise)"
    )
    section_id: str | None = Field(
        None, description="Section used when the sentence names no project nor section"
    )
    due_date: date | None = Field(None, description="Date used when the sentence gives none")
    due_time: time | None = Field(
        None,
        description="Time used when the sentence gives neither a date nor a time; to parse, the "
        "time the task has already",
    )


class TokenOut(BaseModel):
    kind: str = Field(
        description="deadline, recurrence, reminder, duration, time, date, priority, project, "
        "section or label"
    )
    start: int
    end: int
    text: str
    value: str


class QuickAddPreviewOut(BaseModel):
    content: str
    priority: int | None
    project: str | None
    project_id: str | None
    section: str | None
    section_id: str | None
    labels: list[str]
    new_labels: list[str] = Field(description="Labels that will be created")
    unknown_projects: list[str] = Field(
        description="#Name words matching no project; they stay in the title"
    )
    due_date: date | None
    due_time: time | None
    recurrence_text: str | None
    recurrence_rule: str | None
    recurrence_from_completion: bool
    recurrence_until: date | None
    deadline_date: date | None
    duration_minutes: int | None
    reminders: list[int] = Field(description="Minutes before the time of the task")
    untimed_reminders: list[str] = Field(
        description="Reminders left in the title, as the task has no time"
    )
    tokens: list[TokenOut]


@router.post("/parse")
def parse(body: QuickAddIn, actor: CurrentActor, db: Db) -> QuickAddPreviewOut:
    """Shows how the sentence is understood, without creating anything."""
    project_id = body.project_id
    if body.section_id is not None:
        project_id = sections.get_section(db, actor, body.section_id).project_id
    found = quick_add.preview(
        db,
        actor,
        body.text,
        today=body.today,
        parse_dates=body.parse_dates,
        ignored=body.ignored,
        default_project_id=project_id,
        timed=body.due_time is not None,
    )
    r = found.result
    return QuickAddPreviewOut(
        content=r.content,
        priority=r.priority,
        project=r.project,
        project_id=found.project.id if found.project else None,
        section=r.section,
        section_id=found.section.id if found.section else None,
        labels=r.labels,
        new_labels=found.new_labels,
        unknown_projects=found.unknown_projects,
        due_date=r.due_date,
        due_time=r.due_time,
        recurrence_text=r.recurrence_text,
        recurrence_rule=r.recurrence_rule,
        recurrence_from_completion=r.recurrence_from_completion,
        recurrence_until=r.recurrence_until,
        deadline_date=r.deadline_date,
        duration_minutes=r.duration_minutes,
        reminders=r.reminders,
        untimed_reminders=r.untimed_reminders,
        tokens=[TokenOut(**vars(token)) for token in r.tokens],
    )


@router.post("", status_code=status.HTTP_201_CREATED)
def create(body: QuickAddIn, actor: CurrentActor, db: Db, change_id: ChangeId = None) -> TaskOut:
    """Creates the task the sentence describes; missing labels are created."""
    task = quick_add.create_task(
        db,
        actor,
        body.text,
        today=body.today,
        parse_dates=body.parse_dates,
        ignored=body.ignored,
        default_project_id=body.project_id,
        default_section_id=body.section_id,
        default_due_date=body.due_date,
        default_due_time=body.due_time,
    )
    offline.remember(db, actor, change_id, task)
    db.commit()
    return TaskOut.of(task)


class QuickAddLine(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=2000)
    indent: int = Field(0, ge=0, description="Leading spaces or tabs; deeper lines are sub-tasks")


class QuickAddManyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[QuickAddLine] = Field(min_length=1, max_length=quick_add.MAX_LINES)
    project_id: str | None = None
    section_id: str | None = None
    due_date: date | None = None


@router.post("/many", status_code=status.HTTP_201_CREATED)
def create_many(
    body: QuickAddManyIn, actor: CurrentActor, db: Db, change_id: ChangeId = None
) -> list[TaskOut]:
    """Creates one task per line (multi-line paste, SAI-04), all or nothing."""
    created = quick_add.create_tasks(
        db,
        actor,
        [(item.text, item.indent) for item in body.items if item.text.strip()],
        default_project_id=body.project_id,
        default_section_id=body.section_id,
        default_due_date=body.due_date,
    )
    if created:
        offline.remember(db, actor, change_id, created[0])
    db.commit()
    return TaskOut.many(db, created)
