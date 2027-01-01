"""Changes made without the network, sent once it is back (API-03)."""

from datetime import date
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, ValidationError

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskPatch, patch_fields
from praxis.api.tasks import NULLABLE
from praxis.db import utcnow
from praxis.domain import offline, quick_add
from praxis.domain.errors import InvalidError

router = APIRouter(prefix="/offline", tags=["sync"])

ULID = r"^[0-9A-HJKMNP-TV-Z]{26}$"


class QuickAddLineIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(max_length=2000)
    indent: int = Field(0, ge=0)


class OfflineChangeIn(BaseModel):
    """One change. `changes` holds the fields changed; `task` the whole task after the change."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(min_length=8, max_length=64, description="Unique; given by the device")
    at: AwareDatetime = Field(description="When it was made, by the clock of the device")
    kind: offline.Kind
    task_id: str | None = Field(
        None, pattern=ULID, description="A new ULID for `create`: the task keeps it"
    )
    comment_id: str | None = Field(None, pattern=ULID, description="A new ULID for `comment`")
    changes: TaskPatch | None = Field(
        None,
        description="For `create`, `update` and `move`; not the labels of an existing task. "
        "For `quick_add`: the project, section, date and time used when the sentence has none",
    )
    task: TaskPatch | None = Field(
        None,
        description="For `update`, `move` and `comment`: the task as the device shows it after "
        "the change, to create it again if nothing of it is left",
    )
    add_labels: list[str] = Field(default_factory=list)
    remove_labels: list[str] = Field(default_factory=list)
    after_id: str | None = Field(
        None, description="For `move`: the task just before it in its list; null: first"
    )
    occurrence: date | None = Field(
        None, description="For `complete`: the date of the recurring task, counted once"
    )
    reset_subtasks: bool = False
    content: str = Field("", description="The text of a comment")
    lines: list[QuickAddLineIn] = Field(
        default_factory=list, max_length=quick_add.MAX_LINES, description="For `quick_add`"
    )
    today: date | None = Field(None, description="For `quick_add`: the day it was written")
    parse_dates: bool = True
    ignored: list[tuple[int, int]] = Field(default_factory=list)


class OfflineChanges(BaseModel):
    model_config = ConfigDict(extra="forbid")

    device: str = Field(min_length=8, max_length=64, description="The same for all its changes")
    sent_at: AwareDatetime = Field(
        description="Now, by the clock of the device: how wrong it is gets corrected"
    )
    changes: list[dict[str, Any]] = Field(
        min_length=1, max_length=200, description="`OfflineChangeIn`, in the order they were made"
    )


class OfflineOutcome(BaseModel):
    id: str
    status: Literal["applied", "ignored", "refused"] = Field(
        description="ignored: nothing left to do, or done differently later elsewhere"
    )
    task_id: str | None
    title: str | None
    notes: list[offline.Note] = Field(
        description="restored: it was deleted elsewhere. recreated: nothing of it was left. "
        "kept: deleted here, but changed later elsewhere. inbox, no_section: its project or "
        "section is gone. discarded: changed later elsewhere, see `discarded`"
    )
    discarded: dict[str, Any] = Field(description="The values not kept")
    message: str | None = Field(description="Why it was refused")


def _read(raw: dict[str, Any]) -> offline.Change | None:
    """The change, or None when it cannot be read: it is refused, and not those after it."""
    try:
        body = OfflineChangeIn.model_validate(raw)
        changes = patch_fields(body.changes, nullable=NULLABLE) if body.changes else {}
    except (ValidationError, InvalidError):
        return None
    return offline.Change(
        id=body.id,
        at=body.at,
        kind=body.kind,
        task_id=body.task_id,
        comment_id=body.comment_id,
        changes=changes,
        task=body.task.model_dump(exclude_unset=True) if body.task else {},
        add_labels=body.add_labels,
        remove_labels=body.remove_labels,
        after_id=body.after_id,
        occurrence=body.occurrence,
        reset_subtasks=body.reset_subtasks,
        content=body.content,
        lines=[(line.text, line.indent) for line in body.lines],
        today=body.today,
        parse_dates=body.parse_dates,
        ignored=body.ignored,
    )


@router.post("/changes")
def receive_changes(body: OfflineChanges, actor: CurrentActor, db: Db) -> list[OfflineOutcome]:
    """Applies changes made offline, one by one and in order. Sending one again is harmless.

    Against changes made elsewhere meanwhile, the last one wins, field by field. Each answer
    says what came of a change; one that is refused does not stop the others.
    """
    ahead = body.sent_at - utcnow()
    outcomes = []
    for raw in body.changes:
        outcome = offline.receive(db, actor, body.device, ahead, _read(raw), raw)
        db.commit()
        outcomes.append(OfflineOutcome(id=str(raw.get("id", "")), **vars(outcome)))
    return outcomes
