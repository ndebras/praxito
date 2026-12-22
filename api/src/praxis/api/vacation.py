from datetime import date

from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import TaskOut
from praxis.domain import vacation as domain
from praxis.domain import views

router = APIRouter(tags=["vacation"])


class VacationIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start: date
    end: date | None = Field(None, description="Last day, included; null: until stopped")


class PlannedOut(BaseModel):
    start: date
    end: date | None
    active: bool = Field(description="False when it is only planned")


class ReturnOut(BaseModel):
    start: date
    end: date
    tasks: list[TaskOut] = Field(description="Open tasks that were due meanwhile")


class VacationOut(BaseModel):
    current: PlannedOut | None = Field(description="In progress or planned")
    back: ReturnOut | None = Field(description="Tasks to reschedule after a vacation")


def _out(db: Db, actor: CurrentActor) -> VacationOut:
    found, back = domain.current(db, actor), domain.back(db, actor)
    return VacationOut(
        current=PlannedOut(
            start=found.start, end=found.end, active=found.start <= views.today(db, actor)
        )
        if found
        else None,
        back=ReturnOut(start=back.start, end=back.end, tasks=TaskOut.many(db, back.tasks))
        if back
        else None,
    )


@router.get("/vacation")
def get_vacation(actor: CurrentActor, db: Db) -> VacationOut:
    """The vacation in progress or planned, and what to reschedule after one (PLA-10)."""
    return _out(db, actor)


@router.put("/vacation")
def plan_vacation(body: VacationIn, actor: CurrentActor, db: Db) -> VacationOut:
    """Plans a vacation, or changes its days: no reminder goes out and no streak breaks."""
    domain.plan(db, actor, body.start, body.end)
    db.commit()
    return _out(db, actor)


@router.delete("/vacation")
def stop_vacation(actor: CurrentActor, db: Db) -> VacationOut:
    """Back today: ends the vacation in progress, or drops the one planned."""
    domain.stop(db, actor)
    db.commit()
    return _out(db, actor)


@router.post("/vacation/reviewed", status_code=status.HTTP_204_NO_CONTENT)
def vacation_reviewed(actor: CurrentActor, db: Db) -> None:
    """The tasks due during the last vacation are dealt with: stops offering them."""
    domain.reviewed(db, actor)
    db.commit()
