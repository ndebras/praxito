"""Changes made on a device without the network, received later (see docs/offline.md).

Each change says when it was made. Against a change made elsewhere meanwhile, the last one
wins, field by field; what was changed elsewhere, and when, is read in the activity log.
Three fields are groups, as their parts make no sense alone: the date (with its time and its
recurrence), the place (project, section and parent), and the state (open or completed).
Labels are added and removed one by one.

Three rules go further, so that nothing is lost: a change to a task deleted elsewhere brings
it back, a task deleted offline but changed later elsewhere stays, and one whose project is
gone goes to the Inbox.
"""

import logging
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta
from typing import Any, Literal

from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain import comments, quick_add, tasks
from praxis.domain.activity import Snapshot, json_safe
from praxis.domain.actor import Actor
from praxis.domain.errors import DomainError, InvalidError
from praxis.models import ActivityEvent, Comment, OfflineChange, Project, Section, Task

logger = logging.getLogger(__name__)

Kind = Literal[
    "create",
    "quick_add",
    "update",
    "move",
    "complete",
    "reopen",
    "delete",
    "restore",
    "comment",
    "edit_comment",
    "delete_comment",
    "restore_comment",
]
Note = Literal["restored", "recreated", "kept", "inbox", "no_section", "discarded"]

DATE = (
    "due_date",
    "due_time",
    "due_timezone",
    "recurrence_text",
    "recurrence_rule",
    "recurrence_from_completion",
    "recurrence_until",
)
PLACE = ("project_id", "section_id", "parent_id")
GROUPS = {name: group for group in (DATE, PLACE) for name in group}
# A device that was away longer than that sends again what was received: unlikely enough.
REMEMBERED = timedelta(days=180)


@dataclass
class Change:
    id: str
    at: datetime
    kind: Kind
    task_id: str | None = None
    comment_id: str | None = None
    # The fields changed, and the whole task as the device shows it after the change: to fill
    # in a group, and to create the task again when nothing of it is left.
    changes: dict[str, Any] = field(default_factory=dict)
    task: dict[str, Any] = field(default_factory=dict)
    add_labels: list[str] = field(default_factory=list)
    remove_labels: list[str] = field(default_factory=list)
    after_id: str | None = None
    # The date of the recurring task that was completed.
    occurrence: date | None = None
    reset_subtasks: bool = False
    content: str = ""
    # Quick add: (sentence, indent) lines, read as on that day; `changes` holds the project,
    # section and date used when they name none.
    lines: list[tuple[str, int]] = field(default_factory=list)
    today: date | None = None
    parse_dates: bool = True
    ignored: list[tuple[int, int]] = field(default_factory=list)


@dataclass
class Outcome:
    """What came of a change. `notes` tell what the user does not expect."""

    status: Literal["applied", "ignored", "refused"] = "applied"
    task_id: str | None = None
    title: str | None = None
    notes: list[Note] = field(default_factory=list)
    # The values that lost against a later change made elsewhere.
    discarded: dict[str, Any] = field(default_factory=dict)
    message: str | None = None


def receive(
    session: Session, actor: Actor, device: str, ahead: timedelta, change: Change | None, raw: Any
) -> Outcome:
    """Applies one change, unless it was received before. `ahead` is how much the clock of
    the device runs before the server's. `change` is None when `raw` could not be read.
    An error refuses this change only. The caller commits after each change."""
    change_id = str(raw.get("id") if isinstance(raw, dict) else "")[:64]
    if not change_id:
        return Outcome(status="refused", message="a change needs an id")
    known = session.get(OfflineChange, change_id)
    if known is not None:
        if known.owner_id != actor.user_id:
            return Outcome(status="refused", message="this id is taken")
        return Outcome(**known.outcome)
    now = utcnow()
    at = now
    if change is not None:
        # Changes of a device are in order, whatever the time its clock was found to be off.
        last = session.scalar(
            select(func.max(OfflineChange.made_at)).where(
                OfflineChange.owner_id == actor.user_id, OfflineChange.device == device
            )
        )
        at = min(max(change.at - ahead, last or change.at - ahead), now)
    received = OfflineChange(
        id=change_id,
        owner_id=actor.user_id,
        device=device,
        made_at=at,
        received_at=now,
        outcome={},
    )
    # Before the change itself: SQLite then keeps both, or none.
    session.add(received)
    session.flush()
    if change is None:
        outcome = Outcome(status="refused", message="this change could not be read")
    else:
        try:
            with session.begin_nested():
                outcome = _apply(session, replace(actor, at=at), change)
                session.flush()
        except DomainError as error:
            outcome = Outcome("refused", change.task_id, _title(change), message=error.message)
        except OperationalError:
            raise  # the database is busy: the device sends it again
        except Exception:
            # It would fail again and keep all those after it waiting.
            logger.exception("offline change refused")
            outcome = Outcome("refused", change.task_id, _title(change), message="server error")
    received.outcome = vars(outcome)
    return outcome


def remember(session: Session, actor: Actor, change_id: str | None, task: Task) -> None:
    """Keeps the id of what was created at once, as the device sends it again offline when it
    did not get the answer. The caller commits."""
    if not change_id:
        return
    now = actor.at or utcnow()
    outcome = Outcome(task_id=task.id, title=task.content)
    session.add(
        OfflineChange(
            id=change_id,
            owner_id=actor.user_id,
            device="online",
            made_at=now,
            received_at=now,
            outcome=vars(outcome),
        )
    )


def forget_old(session: Session, now: datetime | None = None) -> None:
    limit = (now or utcnow()) - REMEMBERED
    for old in session.scalars(select(OfflineChange).where(OfflineChange.received_at < limit)):
        session.delete(old)


def _title(change: Change) -> str | None:
    title = change.task.get("content") or change.changes.get("content")
    if not title and change.lines:
        title = change.lines[0][0]
    return str(title) if title else None


def _apply(session: Session, actor: Actor, change: Change) -> Outcome:
    outcome = Outcome(task_id=change.task_id, title=_title(change))
    if change.kind in ("edit_comment", "delete_comment", "restore_comment"):
        _change_comment(session, actor, change, outcome)
        return outcome
    if change.kind == "quick_add":
        _quick_add(session, actor, change, outcome)
        return outcome
    if change.task_id is None:
        raise InvalidError("a task is needed", field="task_id")
    task = tasks.find_task(session, actor, change.task_id)
    if change.kind == "create":
        if task is None:
            _create(session, actor, change, outcome, change.changes)
    elif change.kind in ("update", "move", "comment"):
        if task is None:
            task = _create(session, actor, change, outcome, change.task)
            outcome.notes.append("recreated")
            if change.kind == "comment":
                _add_comment(session, actor, task, change)
            return outcome
        if task.deleted_at is not None:
            _bring_back(session, actor, task, outcome)
        if change.kind == "comment":
            _add_comment(session, actor, task, change)
        else:
            _update(session, actor, task, change, outcome)
    elif task is None or (task.deleted_at is not None and change.kind != "restore"):
        # Deleted elsewhere: only a change of what it says brings it back.
        outcome.status = "ignored"
    elif change.kind == "restore":
        if task.deleted_at is None:
            outcome.status = "ignored"
        else:
            tasks.restore_task(session, actor, task.id)
    elif change.kind == "delete":
        _delete(session, actor, task, outcome)
    else:
        _set_state(session, actor, task, change, outcome)
    if task is not None:
        outcome.title = task.content
    return outcome


def _later(session: Session, actor: Actor, task: Task) -> list[ActivityEvent]:
    """What happened to the task after the change, oldest first."""
    query = select(ActivityEvent).where(
        ActivityEvent.object_type == "task",
        ActivityEvent.object_id == task.id,
        ActivityEvent.occurred_at > actor.at,
    )
    return list(session.scalars(query.order_by(ActivityEvent.occurred_at, ActivityEvent.id)))


def _changed_later(events: list[ActivityEvent]) -> set[str]:
    """The fields changed since. A move carries the whole task: it only counts for the
    place when an update says so, and it is enough for the order."""
    changed: set[str] = set()
    for event in events:
        if event.action in ("updated", "completed"):  # a recurring task moved to its next date
            changed.update(event.after or {})
        elif event.action == "moved":
            changed.add("order")
    return changed


def _place(session: Session, actor: Actor, wanted: Snapshot, outcome: Outcome) -> Snapshot:
    """The project, section and parent wanted, without those that are gone."""
    place = {key: wanted[key] for key in PLACE if key in wanted}
    if place.get("parent_id"):
        parent = tasks.find_task(session, actor, place["parent_id"])
        if parent is not None and parent.deleted_at is None:
            return {"parent_id": parent.id}  # the rest follows
        place["parent_id"] = None
    if place.get("project_id"):
        project = session.get(Project, place["project_id"])
        if project is None or project.owner_id != actor.user_id or project.is_archived:
            outcome.notes.append("inbox")
            return {"project_id": None, "section_id": None, "parent_id": None}
    if place.get("section_id"):
        section = session.get(Section, place["section_id"])
        if (
            section is None
            or section.owner_id != actor.user_id
            or section.is_archived
            or place.get("project_id", section.project_id) != section.project_id
        ):
            outcome.notes.append("no_section")
            place["section_id"] = None
    return place


def _create(
    session: Session, actor: Actor, change: Change, outcome: Outcome, fields: dict[str, Any]
) -> Task:
    if not fields.get("content") or change.task_id is None:
        raise InvalidError("nothing is left of this task", field="task_id")
    if session.get(Task, change.task_id) is not None:
        raise InvalidError("this id is taken", field="task_id")
    fields = {k: v for k, v in fields.items() if v is not None}
    place = {k: v for k, v in _place(session, actor, fields, outcome).items() if v is not None}
    for key in PLACE:
        fields.pop(key, None)
    fields.pop("child_order", None)
    return tasks.create_task(
        session, actor, fields.pop("content"), new_id=change.task_id, **fields, **place
    )


def _quick_add(session: Session, actor: Actor, change: Change, outcome: Outcome) -> None:
    lines = [(text, indent) for text, indent in change.lines if text.strip()]
    if not lines:
        raise InvalidError("nothing to add", field="lines")
    defaults = change.changes | _place(session, actor, change.changes, outcome)
    place = {
        "default_project_id": defaults.get("project_id"),
        "default_section_id": defaults.get("section_id"),
        "default_due_date": defaults.get("due_date"),
    }
    if len(lines) > 1:
        task = quick_add.create_tasks(session, actor, lines, today=change.today, **place)[0]
    else:
        task = quick_add.create_task(
            session,
            actor,
            lines[0][0],
            today=change.today,
            parse_dates=change.parse_dates,
            ignored=change.ignored,
            default_due_time=defaults.get("due_time"),
            **place,
        )
    project = session.get_one(Project, task.project_id)
    if not (project.is_inbox if "inbox" in outcome.notes else task.section_id is None):
        # It names its project or section: those it was written in do not matter.
        outcome.notes.clear()
    outcome.task_id, outcome.title = task.id, task.content


def _bring_back(session: Session, actor: Actor, task: Task, outcome: Outcome) -> None:
    last = session.scalars(
        select(ActivityEvent)
        .where(ActivityEvent.object_id == task.id, ActivityEvent.action == "deleted")
        .order_by(ActivityEvent.id.desc())
        .limit(1)
    ).first()
    # Deleted with its section, a task no longer says which one it was in.
    with_section = last is not None and set(last.before or {}) == {"section_id"}
    tasks.restore_task(session, actor, task.id)
    outcome.notes.append("no_section" if with_section else "restored")


def _update(session: Session, actor: Actor, task: Task, change: Change, outcome: Outcome) -> None:
    later = _later(session, actor, task)
    changed_later = _changed_later(later)
    wanted: dict[str, Any] = {}
    for key, value in change.changes.items():
        group = GROUPS.get(key, (key,))
        if changed_later.intersection(group):
            outcome.discarded[key] = json_safe(value)
            continue
        wanted[key] = value
        for other in group:
            if other in change.task:
                wanted[other] = change.task[other]
    labels = _labels(task, change, later)
    if labels is not None:
        wanted["labels"] = labels
    if any(key in wanted for key in PLACE):
        place = _place(session, actor, wanted, outcome)
        wanted = {k: v for k, v in wanted.items() if k not in PLACE} | place
    if outcome.discarded:
        outcome.notes.append("discarded")
    if wanted:
        tasks.update_task(session, actor, task.id, **wanted)
    if (
        change.kind == "update"
        or outcome.discarded
        or "inbox" in outcome.notes
        or "order" in changed_later
    ):
        return  # its place, and so its order, is the one given elsewhere
    tasks.move_task(
        session, actor, task.id, parent_id=task.parent_id, index=0, after_id=change.after_id
    )


def _labels(task: Task, change: Change, later: list[ActivityEvent]) -> list[str] | None:
    """The labels once those of the change are added and removed, or None without any. One
    put or taken off later elsewhere stays as it was left there."""
    if not change.add_labels and not change.remove_labels:
        return None
    touched: set[str] = set()
    for event in later:
        if event.action == "updated" and "labels" in (event.after or {}):
            before, after = (set((state or {})["labels"]) for state in (event.before, event.after))
            touched |= {name.casefold() for name in before ^ after}
    names = {label.name.casefold(): label.name for label in task.labels}
    for name in change.add_labels:
        if name.casefold() not in touched:
            names.setdefault(name.casefold(), name)
    for name in change.remove_labels:
        if name.casefold() not in touched:
            names.pop(name.casefold(), None)
    return list(names.values())


def _set_state(
    session: Session, actor: Actor, task: Task, change: Change, outcome: Outcome
) -> None:
    """Completes or reopens the task, unless the contrary was done later elsewhere."""
    completing = change.kind == "complete"
    later = _later(session, actor, task)
    contrary = "reopened" if completing else "completed"
    if any(event.action == contrary for event in later):
        outcome.status = "ignored"
    elif not completing:
        tasks.reopen_task(session, actor, task.id)
    elif change.occurrence is not None and _already_done(session, task, change.occurrence):
        outcome.status = "ignored"
    else:
        tasks.complete_task(session, actor, task.id, reset_subtasks=change.reset_subtasks)


def _already_done(session: Session, task: Task, occurrence: date) -> bool:
    """Whether this date of a recurring task was completed elsewhere: it counts once."""
    if task.is_completed or task.due_date == occurrence:
        return task.is_completed
    done = session.scalars(
        select(ActivityEvent.before).where(
            ActivityEvent.object_id == task.id, ActivityEvent.action == "completed"
        )
    )
    return any((before or {}).get("due_date") == occurrence.isoformat() for before in done)


def _delete(session: Session, actor: Actor, task: Task, outcome: Outcome) -> None:
    family = tasks.with_descendants(session, task)
    commented = session.scalar(
        select(Comment.id)
        .where(Comment.task_id.in_([t.id for t in family]), Comment.created_at > actor.at)
        .limit(1)
    )
    if commented or any(
        event.action in ("created", "updated")
        for member in family
        for event in _later(session, actor, member)
    ):
        outcome.status = "ignored"
        outcome.notes.append("kept")
        return
    tasks.delete_task(session, actor, task.id)


def _add_comment(session: Session, actor: Actor, task: Task, change: Change) -> None:
    if change.comment_id is None or session.get(Comment, change.comment_id) is None:
        comments.add_comment(
            session, actor, change.content, task_id=task.id, new_id=change.comment_id
        )


def _change_comment(session: Session, actor: Actor, change: Change, outcome: Outcome) -> None:
    comment = session.get(Comment, change.comment_id or "")
    if comment is None or comment.owner_id != actor.user_id:
        raise InvalidError("the comment is gone", field="comment_id")
    if comment.task_id:
        task = session.get_one(Task, comment.task_id)
        outcome.task_id, outcome.title = task.id, task.content
        if task.deleted_at is not None and change.kind == "edit_comment":
            _bring_back(session, actor, task, outcome)
    gone = comment.deleted_at is not None
    if change.kind == "edit_comment":
        if gone:
            comments.restore_comment(session, actor, comment.id)
            outcome.notes.append("restored")
        elif comment.updated_at > actor.at:  # type: ignore[operator]
            outcome.discarded["comment"] = change.content
            outcome.notes.append("discarded")
            return
        comments.update_comment(session, actor, comment.id, change.content)
    elif change.kind == "delete_comment" and not gone:
        comments.delete_comment(session, actor, comment.id)
    elif change.kind == "restore_comment" and gone:
        comments.restore_comment(session, actor, comment.id)
    else:
        outcome.status = "ignored"
