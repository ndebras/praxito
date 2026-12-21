"""Meaning of filter terms (FIL-01): a parsed filter becomes a test on tasks.

Filters run in Python over the user's tasks rather than in SQL: a personal task list
stays small, and dates must be read in the user's zone (a fixed time can fall on
another day there), which SQL cannot do on SQLite. `search:` is the exception: it asks
the full-text index once, then tests membership.

Only open tasks are candidates, unless a term speaks of completion (`completed`,
`completed before: …`): then completed tasks are candidates too. Tasks of archived
projects and deleted tasks never are.
"""

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from fnmatch import fnmatchcase
from typing import Any, NamedTuple
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis import search
from praxis.db import utcnow
from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.filters.parser import And, FilterError, Node, Not, Term, parse, terms
from praxis.models import Label, Project, Section, Task, task_labels
from praxis.quickadd import parse as parse_sentence

type Predicate = Callable[[Any], bool]


class _Label(NamedTuple):
    name: str


@dataclass(slots=True)
class _Row:
    """The fields of a task that terms read: much cheaper to load than a Task."""

    id: str
    project_id: str
    section_id: str | None
    parent_id: str | None
    priority: int
    due_date: date | None
    due_time: time | None
    due_timezone: str | None
    recurrence_rule: str | None
    deadline_date: date | None
    duration_minutes: int | None
    is_completed: bool
    completed_at: datetime | None
    created_at: datetime
    child_order: int
    labels: list[_Label] = field(default_factory=list)


_ROW_COLUMNS = [getattr(Task, name) for name in _Row.__slots__ if name != "labels"]


def _rows(session: Session, owner_id: str, with_completed: bool) -> list[_Row]:
    """The candidate tasks as rows, with their label names: two queries in all."""
    query = select(*_ROW_COLUMNS).where(Task.owner_id == owner_id, Task.deleted_at.is_(None))
    if not with_completed:
        query = query.where(Task.is_completed.is_(False))
    rows = [_Row(*values) for values in session.execute(query)]
    by_id = {row.id: row for row in rows}
    names = session.execute(
        select(task_labels.c.task_id, Label.name)
        .join(Label, Label.id == task_labels.c.label_id)
        .where(Label.owner_id == owner_id)
    )
    for task_id, name in names:
        row = by_id.get(task_id)
        if row is not None:
            row.labels.append(_Label(name))
    return rows


HELP = (
    "terms: today, tomorrow, yesterday, overdue, N days, -N days, no date, no time, "
    "recurring, date: / date before: / date after: <date>, deadline before: <date>, "
    "no deadline, p1-p4, #Project, ##Project, /Section, @label, no labels, subtask, "
    "created before: <date>, completed, completed after: <date>, search: <words>, all"
)

_DAYS = re.compile(r"^(next\s+)?(-?\d+)\s+days?$")
_BOUND = re.compile(
    r"^(due|date|deadline|created|completed)(\s+(?:before|after))?\s*:\s*(.*)$", re.DOTALL
)


@dataclass
class _Context:
    session: Session
    actor: Actor
    zone: ZoneInfo
    today: date
    now: datetime
    projects: list[Project]
    sections: list[Section]
    labels: list[Label]
    searches: dict[str, set[str]] = field(default_factory=dict)

    def day(self, task: Task) -> date | None:
        return views.local_due(task, self.zone)[0]

    def created_day(self, task: Task) -> date:
        return task.created_at.astimezone(self.zone).date()

    def completed_day(self, task: Task) -> date | None:
        if task.completed_at is None:
            return None
        return task.completed_at.astimezone(self.zone).date()


_YEAR = re.compile(r"\d{4}")


def _date(context: _Context, phrase: str, term: Term, *, past: bool = False) -> date:
    """A date phrase read like in quick add. Quick add looks ahead ("3/1" is the next
    3 January); with `past`, for creation and completion, a date without a year that
    falls after today is taken a year earlier."""
    phrase = phrase.strip()
    if not phrase:
        raise FilterError("a date is missing after ':'", term.position, len(term.text))
    if phrase.lower() in ("yesterday", "hier"):
        return context.today - timedelta(days=1)
    result = parse_sentence(phrase, today=context.today, projects=[], sections=[])
    if result.content or result.due_date is None or result.recurrence_rule is not None:
        raise FilterError(
            f"not understood as a date: {phrase!r} (try 'tomorrow', 'next monday' or '3/1')",
            term.position,
            len(term.text),
        )
    day = result.due_date
    if past and day > context.today and not _YEAR.search(phrase):
        day = day.replace(year=day.year - 1)
    return day


def _names(pattern: str, names: list[str], kind: str, term: Term) -> set[str]:
    """Names matching `pattern` (case ignored, `*` as wildcard); an unknown name is an
    error, so that a typo does not silently give an empty list."""
    wanted = pattern.strip().lower()
    if not wanted:
        raise FilterError(f"a {kind} name is missing", term.position, len(term.text))
    found = {name for name in names if fnmatchcase(name.lower(), wanted)}
    if not found and "*" not in wanted:
        raise FilterError(f"no {kind} named {pattern.strip()!r}", term.position, len(term.text))
    return found


def _project_term(context: _Context, text: str, term: Term) -> Predicate:
    with_children = text.startswith("##")
    pattern = text[2:] if with_children else text[1:]
    names = _names(pattern, [p.name for p in context.projects], "project", term)
    ids = {p.id for p in context.projects if p.name in names}
    if with_children:
        children: dict[str | None, list[str]] = {}
        for project in context.projects:
            children.setdefault(project.parent_id, []).append(project.id)
        pending = list(ids)
        while pending:
            for child in children.get(pending.pop(), []):
                if child not in ids:
                    ids.add(child)
                    pending.append(child)
    return lambda task: task.project_id in ids


def _bound_term(context: _Context, what: str, side: str, phrase: str, term: Term) -> Predicate:
    if what == "completed" and not phrase.strip() and not side:
        return lambda task: task.is_completed
    day = _date(context, phrase, term, past=what in ("created", "completed"))

    def compare(value: date | None) -> bool:
        if value is None:
            return False
        if side == "before":
            return value < day
        if side == "after":
            return value > day
        return value == day

    if what in ("due", "date"):
        return lambda task: compare(context.day(task))
    if what == "deadline":
        return lambda task: compare(task.deadline_date)
    if what == "created":
        return lambda task: compare(context.created_day(task))
    return lambda task: compare(context.completed_day(task))


def _overdue(context: _Context, task: Task) -> bool:
    if task.is_completed:
        return False
    day, at = views.local_due(task, context.zone)
    if day is None:
        return False
    return day < context.today or (
        day == context.today and at is not None and at < context.now.time()
    )


_SIMPLE: dict[str, Callable[[_Context], Predicate]] = {
    "all": lambda c: lambda task: True,
    "view all": lambda c: lambda task: True,
    "today": lambda c: lambda task: c.day(task) == c.today,
    "tod": lambda c: lambda task: c.day(task) == c.today,
    "tomorrow": lambda c: lambda task: c.day(task) == c.today + timedelta(days=1),
    "tom": lambda c: lambda task: c.day(task) == c.today + timedelta(days=1),
    "yesterday": lambda c: lambda task: c.day(task) == c.today - timedelta(days=1),
    "overdue": lambda c: lambda task: _overdue(c, task),
    "od": lambda c: lambda task: _overdue(c, task),
    "no date": lambda c: lambda task: task.due_date is None,
    "has date": lambda c: lambda task: task.due_date is not None,
    "no time": lambda c: lambda task: task.due_date is not None and task.due_time is None,
    "has time": lambda c: lambda task: task.due_time is not None,
    "recurring": lambda c: lambda task: task.recurrence_rule is not None,
    "no deadline": lambda c: lambda task: task.deadline_date is None,
    "has deadline": lambda c: lambda task: task.deadline_date is not None,
    "no duration": lambda c: lambda task: task.duration_minutes is None,
    "has duration": lambda c: lambda task: task.duration_minutes is not None,
    "no labels": lambda c: lambda task: not task.labels,
    "no label": lambda c: lambda task: not task.labels,
    "has labels": lambda c: lambda task: bool(task.labels),
    "subtask": lambda c: lambda task: task.parent_id is not None,
    "subtasks": lambda c: lambda task: task.parent_id is not None,
    "no priority": lambda c: lambda task: task.priority == 4,
    "p1": lambda c: lambda task: task.priority == 1,
    "p2": lambda c: lambda task: task.priority == 2,
    "p3": lambda c: lambda task: task.priority == 3,
    "p4": lambda c: lambda task: task.priority == 4,
}


def _term(context: _Context, term: Term) -> Predicate:
    text = " ".join(term.text.split())
    lowered = text.lower()
    if lowered in _SIMPLE:
        return _SIMPLE[lowered](context)
    if text.startswith("#"):
        return _project_term(context, text, term)
    if text.startswith("/"):
        names = _names(text[1:], [s.name for s in context.sections], "section", term)
        ids = {s.id for s in context.sections if s.name in names}
        return lambda task: task.section_id in ids
    if text.startswith("@"):
        names = _names(text[1:], [label.name for label in context.labels], "label", term)
        return lambda task: any(label.name in names for label in task.labels)
    if (days := _DAYS.match(lowered)) is not None:
        count = int(days.group(2))
        if count == 0:
            raise FilterError("a number of days other than 0 is needed", term.position, len(text))
        if count > 0:
            low, high = context.today, context.today + timedelta(days=count - 1)
        else:
            low, high = context.today + timedelta(days=count), context.today - timedelta(days=1)
        return lambda task: (day := context.day(task)) is not None and low <= day <= high
    if lowered.startswith("search:"):
        words = text.split(":", 1)[1].strip()
        if search.match_query(words) is None:
            raise FilterError("words to look for are missing after 'search:'", term.position)
        if words not in context.searches:
            found = search.search_tasks(context.session, context.actor.user_id, words, limit=10_000)
            context.searches[words] = {task.id for task in found}
        ids = context.searches[words]
        return lambda task: task.id in ids
    if (bound := _BOUND.match(lowered)) is not None:
        what, side = bound.group(1), (bound.group(2) or "").strip()
        return _bound_term(context, what, side, text.split(":", 1)[1], term)
    if lowered == "completed":
        return lambda task: task.is_completed
    raise FilterError(
        f"unknown term {text!r}; to look for words in titles, write 'search: {text}'. {HELP}",
        term.position,
        len(term.text),
    )


def _compile(context: _Context, node: Node) -> Predicate:
    if isinstance(node, Term):
        return _term(context, node)
    if isinstance(node, Not):
        inner = _compile(context, node.operand)
        return lambda task: not inner(task)
    left, right = _compile(context, node.left), _compile(context, node.right)
    if isinstance(node, And):
        return lambda task: left(task) and right(task)
    return lambda task: left(task) or right(task)


@dataclass
class Result:
    """One comma-separated part of a query and the tasks it finds."""

    query: str
    tasks: list[Task]


def _parts(query: str) -> list[str]:
    """The text of each comma-separated part, for display."""
    depth, start, parts = 0, 0, []
    for index, char in enumerate(query):
        if char == "(":
            depth += 1
        elif char == ")":
            depth -= 1
        elif char == "," and depth == 0:
            parts.append(query[start:index].strip())
            start = index + 1
    parts.append(query[start:].strip())
    return parts


def _context(session: Session, actor: Actor) -> _Context:
    zone = views.user_zone(session, actor)
    owner = actor.user_id
    return _Context(
        session=session,
        actor=actor,
        zone=zone,
        today=utcnow().astimezone(zone).date(),
        now=utcnow().astimezone(zone),
        projects=list(session.scalars(select(Project).where(Project.owner_id == owner))),
        sections=list(session.scalars(select(Section).where(Section.owner_id == owner))),
        labels=list(session.scalars(select(Label).where(Label.owner_id == owner))),
    )


def check(session: Session, actor: Actor, query: str) -> None:
    """Raises FilterError when `query` cannot be run; used before saving a filter."""
    context = _context(session, actor)
    for node in parse(query):
        _compile(context, node)


def run(session: Session, actor: Actor, query: str, *, limit: int = 500) -> list[Result]:
    """Runs a query: one result per comma-separated part, tasks smart-sorted."""
    nodes = parse(query)
    context = _context(session, actor)
    predicates = [_compile(context, node) for node in nodes]
    with_completed = any(
        t.text.lower().startswith("completed") for node in nodes for t in terms(node)
    )
    archived = {p.id for p in context.projects if p.is_archived}
    rows = [
        row
        for row in _rows(session, actor.user_id, with_completed)
        if row.project_id not in archived
    ]
    matches = []
    for predicate in predicates:
        found = sorted(filter(predicate, rows), key=lambda r: views.smart_key(r, context.zone))
        matches.append([row.id for row in found[:limit]])
    wanted = {task_id for ids in matches for task_id in ids}
    tasks = {task.id: task for task in session.scalars(select(Task).where(Task.id.in_(wanted)))}
    return [
        Result(query=text, tasks=[tasks[task_id] for task_id in ids])
        for text, ids in zip(_parts(query), matches, strict=True)
    ]
