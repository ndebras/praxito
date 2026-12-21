from fastapi import APIRouter, status

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import ProjectIn, ProjectOut, ProjectPatch, patch_fields
from praxis.domain import projects

router = APIRouter(prefix="/projects", tags=["projects"])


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


@router.patch("/{project_id}")
def update_project(project_id: str, body: ProjectPatch, actor: CurrentActor, db: Db) -> ProjectOut:
    fields = patch_fields(body, nullable={"icon", "parent_id"})
    project = projects.update_project(db, actor, project_id, **fields)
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
