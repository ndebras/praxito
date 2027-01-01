"""Quick add (SAI-01): one sentence turned into a task, in English or French.

`preview` shows what the sentence means without writing anything; `create_task`
creates the task. Both read dates in the user's zone and know the user's projects,
so that `#Name` is only taken as a project when that project exists.
"""

import re
from dataclasses import dataclass
from datetime import date, time
from typing import Any

from sqlalchemy.orm import Session

from praxis.domain import labels, projects, reminders, sections, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.models import Project, Section, Task
from praxis.quickadd import ParseResult, parse
from praxis.quickadd.parser import LINK

# `#word` left in the title once known projects are taken out.
UNKNOWN_PROJECT = re.compile(r"(?:^|(?<=\s))#([^\s#@]+)")


@dataclass
class Preview:
    result: ParseResult
    project: Project | None
    section: Section | None
    new_labels: list[str]
    today: date

    @property
    def unknown_projects(self) -> list[str]:
        """`#Name` words that match no project: they stay in the title."""
        if self.project is not None:
            return []
        return UNKNOWN_PROJECT.findall(LINK.sub("", self.result.content))


def preview(
    session: Session,
    actor: Actor,
    text: str,
    *,
    today: date | None = None,
    parse_dates: bool = True,
    ignored: list[tuple[int, int]] | None = None,
    default_project_id: str | None = None,
    timed: bool = False,
) -> Preview:
    """Parses `text` for this user; nothing is written.

    `/Section` is read among the sections of the project the sentence names, or else
    of `default_project_id` (the Inbox when absent). `timed`: the task has a time even if
    the sentence gives none, so a reminder before it makes sense.
    """
    day = today or views.today(session, actor)
    known = {p.name: p for p in projects.list_projects(session, actor) if not p.is_inbox}

    def run(section_names: list[str]) -> ParseResult:
        return parse(
            text,
            today=day,
            projects=list(known),
            sections=section_names,
            parse_dates=parse_dates,
            ignored=ignored,
            timed=timed,
        )

    result = run([])
    project = known[result.project] if result.project is not None else None
    target = project.id if project else default_project_id or projects.get_inbox(session, actor).id
    by_name = {s.name: s for s in sections.list_sections(session, actor, target)}
    section = None
    if by_name and "/" in text:
        result = run(list(by_name))
        section = by_name.get(result.section) if result.section is not None else None
    new_labels = [name for name in result.labels if labels.find_label(session, actor, name) is None]
    return Preview(
        result=result, project=project, section=section, new_labels=new_labels, today=day
    )


def create_task(
    session: Session,
    actor: Actor,
    text: str,
    *,
    today: date | None = None,
    parse_dates: bool = True,
    ignored: list[tuple[int, int]] | None = None,
    default_project_id: str | None = None,
    default_section_id: str | None = None,
    default_due_date: date | None = None,
    default_due_time: time | None = None,
) -> Task:
    """Creates the task described by `text`; missing labels are created.

    `default_project_id`, `default_section_id` and `default_due_date` apply when the
    sentence names no project (or section) or no date, as when adding from a project
    page, one of its sections or Today. A time alone ("Dentist 15:00") is on the default
    date; `default_due_time` applies when the sentence names neither a date nor a time.
    A time without a zone is floating: it follows the device's zone.
    """
    if default_section_id is not None:
        default_project_id = sections.get_section(session, actor, default_section_id).project_id

    def read(timed: bool) -> Preview:
        return preview(
            session,
            actor,
            text,
            today=today,
            parse_dates=parse_dates,
            ignored=ignored,
            default_project_id=default_project_id,
            timed=timed,
        )

    found = read(timed=default_due_time is not None)
    if found.result.reminders and any(t.kind == "date" for t in found.result.tokens):
        found = read(timed=False)  # a day without a time drops the default time
    r = found.result
    section_id = found.section.id if found.section else None
    if found.project is None and section_id is None:
        section_id = default_section_id
    named = {token.kind for token in r.tokens}
    due_date, due_time = r.due_date, r.due_time
    if default_due_date is not None and not named & {"date", "recurrence"}:
        due_date = default_due_date
    if default_due_time is not None and not named & {"date", "time"}:
        due_time = default_due_time
    fields: dict[str, Any] = {
        "project_id": found.project.id if found.project else default_project_id,
        "section_id": section_id,
        "priority": r.priority,
        "due_date": due_date,
        "due_time": due_time,
        "recurrence_text": r.recurrence_text,
        "recurrence_rule": r.recurrence_rule,
        "recurrence_from_completion": r.recurrence_from_completion,
        "recurrence_until": r.recurrence_until,
        "deadline_date": r.deadline_date,
        "duration_minutes": r.duration_minutes,
        "labels": r.labels,
    }
    task = tasks.create_task(
        session, actor, r.content, **{k: v for k, v in fields.items() if v is not None}
    )
    for minutes in r.reminders[: reminders.MAX_PER_TASK]:
        reminders.add_reminder(session, actor, task.id, minutes_before=minutes)
    return task


MAX_LINES = 200


def create_tasks(
    session: Session,
    actor: Actor,
    lines: list[tuple[str, int]],
    *,
    today: date | None = None,
    default_project_id: str | None = None,
    default_section_id: str | None = None,
    default_due_date: date | None = None,
) -> list[Task]:
    """One task per (sentence, indent) line, as from a multi-line paste (SAI-04).

    A line indented more than the one before becomes a sub-task of the closest line
    above with a smaller indent; sub-tasks follow their parent's project.
    """
    if len(lines) > MAX_LINES:
        raise InvalidError(
            f"at most {MAX_LINES} lines at once", field="items", expected=f"<= {MAX_LINES}"
        )
    created: list[Task] = []
    stack: list[tuple[int, Task]] = []
    for text, indent in lines:
        while stack and stack[-1][0] >= indent:
            stack.pop()
        task = create_task(
            session,
            actor,
            text,
            today=today,
            default_project_id=default_project_id,
            default_section_id=default_section_id,
            default_due_date=default_due_date,
        )
        if stack:
            task = tasks.update_task(session, actor, task.id, parent_id=stack[-1][1].id)
        stack.append((indent, task))
        created.append(task)
    return created


DUE_FIELDS = (
    "due_date",
    "due_time",
    "recurrence_text",
    "recurrence_rule",
    "recurrence_from_completion",
    "recurrence_until",
)


def parse_due(session: Session, actor: Actor, phrase: str) -> dict[str, Any]:
    """The task fields of a date phrase ("tomorrow 3pm", "chaque 1er du mois").

    An empty phrase clears the date and the recurrence. Every word must be understood:
    a phrase that is not wholly a date is refused rather than half applied.
    """
    if not phrase.strip():
        return dict.fromkeys(DUE_FIELDS)
    r = parse(phrase, today=views.today(session, actor), projects=[], sections=[])
    if r.content or r.due_date is None or r.reminders:
        raise InvalidError(
            f"not understood as a date: {phrase!r}",
            field="due",
            expected="a date or recurrence such as 'tomorrow 15:00' or 'every 1st of the month'",
        )
    return {
        "due_date": r.due_date,
        "due_time": r.due_time,
        "recurrence_text": r.recurrence_text,
        "recurrence_rule": r.recurrence_rule,
        "recurrence_from_completion": r.recurrence_from_completion,
        "recurrence_until": r.recurrence_until,
    }
