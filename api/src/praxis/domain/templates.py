"""Project templates (ORG-09, SAI-07): a project saved to be created again later.

A template is a document (`Content`), stored as JSON and exported as it is. Its days are
numbers counted from the start of the project: day 0 is the earliest date or deadline of
the saved project, and becomes the start date given when the template is used.

It keeps the sections, the tasks with their sub-tasks, labels, priorities, durations,
recurrences and reminders. Comments, files and sub-projects are left out.
"""

from collections.abc import Iterable, Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    ValidationError,
    model_validator,
)
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from praxis import recurrence
from praxis.db import utcnow
from praxis.domain import activity, projects, reminders, sections, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.common import check_timezone, clean_name
from praxis.domain.errors import DomainError, InvalidError, NotFoundError
from praxis.models import PRIORITY_DEFAULT, Project, Reminder, Section, Task, Template

NAME_MAX = projects.NAME_MAX
MAX_TASKS = 1000
MAX_SECTIONS = 100


def _timezone(value: str) -> str:
    try:
        return check_timezone(value, field="due_timezone")
    except DomainError as error:
        raise ValueError(error.message) from None


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=NAME_MAX)]
Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=tasks.CONTENT_MAX)
]
LabelName = Annotated[str, StringConstraints(pattern=r"^[^\s@]\S*$", max_length=100)]
Clock = time  # the name is hidden by the field `time` below
Day = Annotated[int, Field(ge=-36500, le=36500)]


class _Part(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ReminderPart(_Part):
    """`minutes_before` the task's time, or at a time of a day (in the user's zone)."""

    minutes_before: Annotated[int, Field(ge=0, le=reminders.MAX_MINUTES_BEFORE)] | None = None
    day: Day | None = None
    time: Clock | None = None

    @model_validator(mode="after")
    def _one_kind(self) -> "ReminderPart":
        moment = (self.day is not None, self.time is not None)
        if any(moment) != all(moment) or (self.minutes_before is None) != all(moment):
            raise ValueError("give minutes_before, or day and time")
        return self


class TaskPart(_Part):
    content: Title
    description: str = ""
    section: int | None = Field(None, ge=0, description="Position in `sections`")
    priority: int = Field(PRIORITY_DEFAULT, ge=1, le=4)
    labels: list[LabelName] = []
    due_day: Day | None = None
    due_time: time | None = None
    due_timezone: Annotated[str, AfterValidator(_timezone)] | None = None
    recurrence_text: str | None = Field(None, max_length=200)
    recurrence_rule: str | None = None
    recurrence_from_completion: bool = False
    recurrence_until_day: Day | None = None
    deadline_day: Day | None = None
    duration_minutes: int | None = Field(None, gt=0)
    auto_reminder: bool = True
    reminders: list[ReminderPart] = Field([], max_length=reminders.MAX_PER_TASK)
    subtasks: list["TaskPart"] = []

    @model_validator(mode="after")
    def _dates(self) -> "TaskPart":
        if self.due_day is None and (self.due_time or self.recurrence_rule):
            raise ValueError("a time or a recurrence needs due_day")
        if self.due_time is None and any(r.minutes_before is not None for r in self.reminders):
            raise ValueError("minutes_before needs due_time")
        if self.recurrence_rule is not None:
            self.recurrence_rule = recurrence.normalize(self.recurrence_rule)
        return self


class SectionPart(_Part):
    name: Name
    description: str = ""


class Content(_Part):
    format: Literal["praxito-template"] = "praxito-template"
    version: Literal[1] = 1
    name: Name
    description: str = ""
    color: str = Field("grey", max_length=32)
    icon: str | None = Field(None, max_length=64)
    view_style: Literal["list", "board", "calendar", "table"] = "list"
    sections: list[SectionPart] = Field([], max_length=MAX_SECTIONS)
    tasks: list[TaskPart] = []

    @model_validator(mode="after")
    def _limits(self) -> "Content":
        count = 0
        for task, depth in _walk(self.tasks):
            count += 1
            if depth > tasks.MAX_SUBTASK_DEPTH:
                raise ValueError(f"sub-tasks are limited to {tasks.MAX_SUBTASK_DEPTH} levels")
            if task.section is not None and task.section >= len(self.sections):
                raise ValueError(f"the task {task.content!r} is in a section that is not listed")
        if count > MAX_TASKS:
            raise ValueError(f"a template holds at most {MAX_TASKS} tasks")
        return self


def _walk(parts: Iterable[TaskPart], depth: int = 0) -> Iterator[tuple[TaskPart, int]]:
    for part in parts:
        yield part, depth
        yield from _walk(part.subtasks, depth + 1)


def parse(data: Any) -> Content:
    """The document of an exported template; an error says where it is wrong."""
    try:
        return Content.model_validate(data)
    except ValidationError as error:
        first = error.errors()[0]
        where = ".".join(str(step) for step in first["loc"])
        raise InvalidError(
            f"not a valid template: {f'{where}: ' if where else ''}{first['msg']}",
            field=where or "template",
            expected="a file exported from the templates of Praxito",
        ) from None


def content(template: Template) -> Content:
    """The template's document, under its current name."""
    return Content.model_validate({**template.content, "name": template.name})


def task_count(template: Template) -> int:
    return sum(1 for _ in _walk(content(template).tasks))


def has_dates(template: Template) -> bool:
    """Whether the start date changes anything."""
    return any(
        part.due_day is not None
        or part.deadline_day is not None
        or any(r.day is not None for r in part.reminders)
        for part, _depth in _walk(content(template).tasks)
    )


def list_templates(session: Session, actor: Actor) -> list[Template]:
    query = select(Template).where(Template.owner_id == actor.user_id)
    return list(session.scalars(query.order_by(func.lower(Template.name), Template.id)))


def get_template(session: Session, actor: Actor, template_id: str) -> Template:
    template = session.get(Template, template_id)
    if template is None or template.owner_id != actor.user_id:
        raise NotFoundError(f"template {template_id} not found", field="template_id")
    return template


def _named(session: Session, actor: Actor, name: str) -> Template | None:
    wanted = name.strip().casefold()
    return next(
        (t for t in list_templates(session, actor) if t.name.casefold() == wanted),
        None,
    )


def resolve_template(session: Session, actor: Actor, ref: str) -> Template:
    """A template by id, or else by name (without case)."""
    template = session.get(Template, ref)
    if template is not None and template.owner_id == actor.user_id:
        return template
    found = _named(session, actor, ref)
    if found is None:
        raise NotFoundError(
            f"template {ref!r} not found", field="template", expected="a template id or exact name"
        )
    return found


def _free(session: Session, actor: Actor, name: str, template: Template | None = None) -> str:
    """The cleaned name, refused when another template has it."""
    name = clean_name(name, field="name", max_length=NAME_MAX)
    existing = _named(session, actor, name)
    if existing is not None and existing is not template:
        raise InvalidError(
            f"a template is already named {existing.name!r}",
            field="name",
            expected="another name, or save over that template",
        )
    return name


def _capture(
    session: Session, actor: Actor, project_id: str, *, include_completed: bool
) -> Content:
    project = projects.get_project(session, actor, project_id)
    zone = views.user_zone(session, actor)
    kept = sections.list_sections(session, actor, project.id)
    positions: dict[str | None, int | None] = {s.id: i for i, s in enumerate(kept)}
    positions[None] = None
    query = select(Task).where(Task.project_id == project.id, Task.deleted_at.is_(None))
    if not include_completed:
        query = query.where(Task.is_completed.is_(False))
    children: dict[str | None, list[Task]] = {}
    for task in session.scalars(query.order_by(Task.child_order, Task.created_at, Task.id)):
        if task.section_id in positions:  # not in an archived section
            children.setdefault(task.parent_id, []).append(task)

    def family(parent_id: str | None) -> Iterator[Task]:
        for task in children.get(parent_id, []):
            yield task
            yield from family(task.id)

    # A sub-task whose parent is left out goes with it.
    saved = list(family(None))
    days = [day for task in saved for day in (task.due_date, task.deadline_date) if day]
    start = min(days, default=views.today(session, actor))

    def offset(day: date | None) -> int | None:
        return None if day is None else (day - start).days

    of_tasks: dict[str, list[ReminderPart]] = {}
    for reminder in session.scalars(
        select(Reminder)
        .join(Task, Task.id == Reminder.task_id)
        .where(Task.project_id == project.id, Reminder.occurrence.is_(None))
        .order_by(Reminder.created_at, Reminder.id)
    ):
        if reminder.remind_at is None:
            part = ReminderPart(minutes_before=reminder.minutes_before)
        else:
            local = reminder.remind_at.astimezone(zone)
            part = ReminderPart(day=offset(local.date()), time=local.time())
        of_tasks.setdefault(reminder.task_id, []).append(part)

    def part_of(task: Task) -> TaskPart:
        return TaskPart(
            content=task.content,
            description=task.description,
            section=positions[task.section_id],
            priority=task.priority,
            labels=[label.name for label in task.labels],
            due_day=offset(task.due_date),
            due_time=task.due_time,
            due_timezone=task.due_timezone,
            recurrence_text=task.recurrence_text,
            recurrence_rule=task.recurrence_rule,
            recurrence_from_completion=task.recurrence_from_completion,
            recurrence_until_day=offset(task.recurrence_until),
            deadline_day=offset(task.deadline_date),
            duration_minutes=task.duration_minutes,
            auto_reminder=task.auto_reminder,
            # Without a time, "minutes before" means nothing any more.
            reminders=[
                r
                for r in of_tasks.get(task.id, [])
                if task.due_time is not None or r.minutes_before is None
            ],
            subtasks=[part_of(child) for child in children.get(task.id, [])],
        )

    try:
        return Content(
            name=project.name,
            description=project.description,
            color=project.color,
            icon=project.icon,
            view_style=project.view_style,  # type: ignore[arg-type]
            sections=[SectionPart(name=s.name, description=s.description) for s in kept],
            tasks=[part_of(task) for task in children.get(None, [])],
        )
    except ValidationError as error:
        raise InvalidError(
            f"this project cannot be saved as a template: {error.errors()[0]['msg']}",
            field="project_id",
        ) from None


def _add(session: Session, actor: Actor, name: str, document: Content) -> Template:
    template = Template(owner_id=actor.user_id, name=name, content=document.model_dump(mode="json"))
    session.add(template)
    session.flush()
    activity.record(actor, template, "created", after={"name": name})
    return template


def save_project(
    session: Session,
    actor: Actor,
    project_id: str,
    *,
    name: str | None = None,
    include_completed: bool = False,
) -> Template:
    """Saves the project as a new template, named after it unless `name` is given."""
    document = _capture(session, actor, project_id, include_completed=include_completed)
    return _add(session, actor, _free(session, actor, name or document.name), document)


def replace_template(
    session: Session,
    actor: Actor,
    template_id: str,
    project_id: str,
    *,
    include_completed: bool = False,
) -> Template:
    """Saves the project over a template, which keeps its name."""
    template = get_template(session, actor, template_id)
    document = _capture(session, actor, project_id, include_completed=include_completed)
    template.content = document.model_dump(mode="json")
    template.updated_at = utcnow()
    session.flush()
    activity.record(actor, template, "updated", after={"name": template.name})
    return template


def rename_template(session: Session, actor: Actor, template_id: str, name: str) -> Template:
    template = get_template(session, actor, template_id)
    before = template.name
    template.name = _free(session, actor, name, template)
    session.flush()
    if template.name != before:
        activity.record(
            actor, template, "updated", before={"name": before}, after={"name": template.name}
        )
    return template


def import_template(session: Session, actor: Actor, data: Any) -> Template:
    """Adds an exported template; a name already taken gets a number."""
    document = parse(data)
    name, number = document.name, 1
    while _named(session, actor, name) is not None:
        number += 1
        suffix = f" ({number})"
        name = document.name[: NAME_MAX - len(suffix)] + suffix
    return _add(session, actor, name, document)


def delete_template(session: Session, actor: Actor, template_id: str) -> None:
    """Deletes the template; the projects created from it stay."""
    template = get_template(session, actor, template_id)
    activity.record(actor, template, "deleted", before={"name": template.name})
    session.delete(template)
    session.flush()


def _first_date(part: TaskPart, day: date | None, until: date | None) -> date | None:
    """The day of a recurring task moved to the first date of its series: a task of every
    Monday stays on a Monday, whatever the start date."""
    if day is None or part.recurrence_rule is None or part.recurrence_from_completion:
        return day
    before = day - timedelta(days=1)
    return (
        recurrence.next_occurrence(part.recurrence_rule, start=day, after=before, until=until)
        or day
    )


def instantiate(
    session: Session,
    actor: Actor,
    template_id: str,
    *,
    name: str | None = None,
    start_date: date | None = None,
) -> Project:
    """Creates a project from the template; day 0 falls on `start_date` (today when
    missing). A reminder whose moment is already past is left out."""
    template = get_template(session, actor, template_id)
    document = content(template)
    start = start_date or views.today(session, actor)
    zone = views.user_zone(session, actor)
    now = utcnow()

    def day_of(offset: int | None) -> date | None:
        return None if offset is None else start + timedelta(days=offset)

    project = projects.create_project(
        session,
        actor,
        name or template.name,
        description=document.description,
        color=document.color,
        icon=document.icon,
        view_style=document.view_style,
    )
    made: list[Section] = [
        sections.create_section(session, actor, project.id, s.name, description=s.description)
        for s in document.sections
    ]

    def create(part: TaskPart, order: int, parent: Task | None) -> None:
        until = day_of(part.recurrence_until_day)
        place: dict[str, Any] = {"parent_id": parent.id} if parent else {"project_id": project.id}
        if parent is None and part.section is not None:
            place["section_id"] = made[part.section].id
        task = tasks.create_task(
            session,
            actor,
            part.content,
            **place,
            child_order=order,
            description=part.description,
            priority=part.priority,
            labels=part.labels,
            due_date=_first_date(part, day_of(part.due_day), until),
            due_time=part.due_time,
            due_timezone=part.due_timezone,
            recurrence_text=part.recurrence_text,
            recurrence_rule=part.recurrence_rule,
            recurrence_from_completion=part.recurrence_from_completion,
            recurrence_until=until,
            deadline_date=day_of(part.deadline_day),
            duration_minutes=part.duration_minutes,
            auto_reminder=part.auto_reminder,
        )
        for reminder in part.reminders:
            day = day_of(reminder.day)
            if day is None or reminder.time is None:
                reminders.add_reminder(
                    session, actor, task.id, minutes_before=reminder.minutes_before
                )
                continue
            moment = datetime.combine(day, reminder.time, zone).astimezone(UTC)
            if moment > now:
                reminders.add_reminder(session, actor, task.id, remind_at=moment)
        for position, child in enumerate(part.subtasks):
            create(child, position, task)

    try:
        for position, part in enumerate(document.tasks):
            create(part, position, None)
    except OverflowError:
        raise InvalidError(
            "a date of the template would be out of the calendar", field="start_date"
        ) from None
    return project
