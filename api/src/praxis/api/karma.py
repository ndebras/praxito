from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.domain import karma as domain

router = APIRouter(tags=["productivity"])


class GoalsBody(BaseModel):
    model_config = ConfigDict(extra="forbid", from_attributes=True)

    daily: int = Field(ge=0, le=domain.MAX_GOAL, description="Tasks per day; 0: no goal")
    weekly: int = Field(ge=0, le=domain.MAX_GOAL, description="Tasks per week; 0: no goal")
    days_off: list[int] = Field(
        max_length=7, description="Days that do not break a streak, 1 (Monday) to 7 (Sunday)"
    )


class DayPointsOut(BaseModel):
    day: date
    completed: int = Field(description="Points of the tasks completed")
    bonus: int = Field(description="Points of the goals reached")
    late: int = Field(description="Points lost for tasks more than 4 days late")


class StreakOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    current: int
    best: int


class KarmaOut(BaseModel):
    points: int
    level: str
    level_points: int = Field(description="Points where this level starts")
    next_level: str | None = Field(description="Null at the highest one")
    next_level_points: int | None
    goals: GoalsBody
    today_count: int
    week_count: int
    daily_streak: StreakOut = Field(description="In days")
    weekly_streak: StreakOut = Field(description="In weeks")
    days: list[DayPointsOut] = Field(description="The last 7 days, today last")


@router.get("/karma")
def get_karma(actor: CurrentActor, db: Db) -> KarmaOut:
    """Points, level, goals and streaks (SUI-03), worked out from the activity log."""
    found = domain.karma(db, actor)
    start, level = domain.LEVELS[found.level]
    following = domain.LEVELS[found.level + 1] if found.level + 1 < len(domain.LEVELS) else None
    return KarmaOut(
        points=found.points,
        level=level,
        level_points=start,
        next_level=following[1] if following else None,
        next_level_points=following[0] if following else None,
        goals=GoalsBody(
            daily=found.goal.daily, weekly=found.goal.weekly, days_off=list(found.goal.days_off)
        ),
        today_count=found.days[found.today].count,
        week_count=found.week_count,
        daily_streak=StreakOut.model_validate(found.daily_streak),
        weekly_streak=StreakOut.model_validate(found.weekly_streak),
        days=[
            DayPointsOut(day=day, completed=points.completed, bonus=points.bonus, late=points.late)
            for day, points in list(found.days.items())[-7:]
        ],
    )


@router.put("/settings/goals")
def set_goals(body: GoalsBody, actor: CurrentActor, db: Db) -> GoalsBody:
    """Sets the goals from today on: the points and streaks of the past stay."""
    domain.set_goals(db, actor, domain.Goal(body.daily, body.weekly, tuple(body.days_off)))
    db.commit()
    return GoalsBody(daily=body.daily, weekly=body.weekly, days_off=sorted(set(body.days_off)))
