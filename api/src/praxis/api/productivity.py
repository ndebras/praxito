from datetime import date

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.domain import productivity as domain

router = APIRouter(tags=["productivity"])


class DayCount(BaseModel):
    day: date
    count: int


class WeekCount(BaseModel):
    start: date = Field(description="Its Monday")
    count: int


class ProjectCount(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    project_id: str | None = Field(description="Null for deleted projects, together")
    name: str
    count: int


class ProductivityOut(BaseModel):
    today: date
    days: list[DayCount] = Field(description="Every day up to today, zeros included")
    weeks: list[WeekCount] = Field(description="Every week, this one last")
    projects: list[ProjectCount] = Field(description="Most completed first")


@router.get("/productivity")
def productivity(
    actor: CurrentActor, db: Db, weeks: int = Query(4, ge=1, le=52)
) -> ProductivityOut:
    """Tasks completed by day, week and project over the last weeks (SUI-04). Each
    completion of a recurring task counts; one that was undone does not."""
    found = domain.productivity(db, actor, weeks)
    return ProductivityOut(
        today=found.today,
        days=[DayCount(day=day, count=count) for day, count in found.days.items()],
        weeks=[WeekCount(start=start, count=count) for start, count in found.weeks.items()],
        projects=[ProjectCount.model_validate(item) for item in found.projects],
    )
