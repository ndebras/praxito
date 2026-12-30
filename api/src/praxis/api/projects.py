from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import ProjectIn, ProjectOut, ProjectPatch, TaskOut, patch_fields
from praxis.domain import insights, projects

router = APIRouter(prefix="/projects", tags=["projects"])


class InsightsOut(BaseModel):
    completed: int = Field(description="Completed tasks and sub-tasks")
    total: int
    percent: int = Field(description="Rounded down: 100 only when everything is completed")
    at_risk: list[TaskOut] = Field(description="Overdue, or a deadline past or within 48 hours")
    this_week: int = Field(description="Completed since Monday, recurring tasks included")
    last_week: int


@router.get("")
def list_projects(actor: CurrentActor, db: Db, include_archived: bool = False) -> list[ProjectOut]:
    found = projects.list_projects(db, actor, include_archived=include_archived)
    return [ProjectOut.model_validate(project) for project in found]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_project(body: ProjectIn, actor: CurrentActor, db: Db) -> ProjectOut:
    fields = body.model_dump(exclude_none=True)
    project = projects.create_project(db, actor, fields.pop("name"), **fields)
    db.commit()
    return ProjectOut.model_validate(project)


@router.get("/{project_id}")
def get_project(project_id: str, actor: CurrentActor, db: Db) -> ProjectOut:
    return ProjectOut.model_validate(projects.get_project(db, actor, project_id))


@router.get("/{project_id}/insights")
def project_insights(project_id: str, actor: CurrentActor, db: Db) -> InsightsOut:
    """Progress, tasks at risk, and completed tasks compared to the last week (SUI-05)."""
    found = insights.project_insights(db, actor, project_id)
    return InsightsOut(
        completed=found.completed,
        total=found.total,
        percent=found.percent,
        at_risk=TaskOut.many(db, found.at_risk),
        this_week=found.this_week,
        last_week=found.last_week,
    )


@router.patch("/{project_id}")
def update_project(project_id: str, body: ProjectPatch, actor: CurrentActor, db: Db) -> ProjectOut:
    fields = patch_fields(body, nullable={"icon", "parent_id"})
    project = projects.update_project(db, actor, project_id, **fields)
    db.commit()
    return ProjectOut.model_validate(project)


class ProjectMove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=0, description="Position among the projects of the same parent, from 0")


@router.post("/{project_id}/move")
def move_project(project_id: str, body: ProjectMove, actor: CurrentActor, db: Db) -> ProjectOut:
    """Changes the place of the project in the sidebar; its sub-projects follow."""
    project = projects.move_project(db, actor, project_id, body.index)
    db.commit()
    return ProjectOut.model_validate(project)


@router.post("/{project_id}/archive")
def archive_project(project_id: str, actor: CurrentActor, db: Db) -> ProjectOut:
    project = projects.archive_project(db, actor, project_id)
    db.commit()
    return ProjectOut.model_validate(project)


@router.post("/{project_id}/unarchive")
def unarchive_project(project_id: str, actor: CurrentActor, db: Db) -> ProjectOut:
    project = projects.unarchive_project(db, actor, project_id)
    db.commit()
    return ProjectOut.model_validate(project)


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_project(project_id: str, actor: CurrentActor, db: Db) -> None:
    """Deletes the project, its sub-projects and their tasks for good."""
    projects.delete_project(db, actor, project_id)
    db.commit()
