"""Project templates (ORG-09, SAI-07): save, use, export and import."""

import re
from datetime import date, datetime
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Response, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import ProjectOut
from praxis.domain import templates
from praxis.models import Template

router = APIRouter(prefix="/templates", tags=["templates"])


class TemplateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    name: str | None = Field(None, description="The project's name when missing")
    include_completed: bool = Field(False, description="Completed tasks come back open")


class TemplateContentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    project_id: str
    include_completed: bool = False


class TemplatePatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str


class InstantiateIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(None, description="Name of the project; the template's when missing")
    start_date: date | None = Field(
        None, description="The day of the template's earliest date; today when missing"
    )


class TemplateOut(BaseModel):
    id: str
    name: str
    color: str
    task_count: int = Field(description="Tasks and sub-tasks")
    has_dates: bool = Field(description="False: the start date changes nothing")
    updated_at: datetime

    @classmethod
    def of(cls, template: Template) -> "TemplateOut":
        return cls(
            id=template.id,
            name=template.name,
            color=template.content["color"],
            task_count=templates.task_count(template),
            has_dates=templates.has_dates(template),
            updated_at=template.updated_at,
        )


@router.get("")
def list_templates(actor: CurrentActor, db: Db) -> list[TemplateOut]:
    return [TemplateOut.of(t) for t in templates.list_templates(db, actor)]


@router.post("", status_code=status.HTTP_201_CREATED)
def save_project(body: TemplateIn, actor: CurrentActor, db: Db) -> TemplateOut:
    """Saves a project as a new template."""
    template = templates.save_project(
        db, actor, body.project_id, name=body.name, include_completed=body.include_completed
    )
    db.commit()
    return TemplateOut.of(template)


@router.post("/import", status_code=status.HTTP_201_CREATED)
def import_template(body: dict[str, Any], actor: CurrentActor, db: Db) -> TemplateOut:
    """Adds a template from its exported document. A name already taken gets a number."""
    template = templates.import_template(db, actor, body)
    db.commit()
    return TemplateOut.of(template)


@router.patch("/{template_id}")
def rename_template(
    template_id: str, body: TemplatePatch, actor: CurrentActor, db: Db
) -> TemplateOut:
    template = templates.rename_template(db, actor, template_id, body.name)
    db.commit()
    return TemplateOut.of(template)


@router.put("/{template_id}/content")
def replace_template(
    template_id: str, body: TemplateContentIn, actor: CurrentActor, db: Db
) -> TemplateOut:
    """Saves a project over a template, which keeps its name."""
    template = templates.replace_template(
        db, actor, template_id, body.project_id, include_completed=body.include_completed
    )
    db.commit()
    return TemplateOut.of(template)


@router.delete("/{template_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_template(template_id: str, actor: CurrentActor, db: Db) -> None:
    templates.delete_template(db, actor, template_id)
    db.commit()


@router.post("/{template_id}/instantiate", status_code=status.HTTP_201_CREATED)
def instantiate(template_id: str, body: InstantiateIn, actor: CurrentActor, db: Db) -> ProjectOut:
    """Creates a project from a template, its dates counted from the start date."""
    project = templates.instantiate(
        db, actor, template_id, name=body.name, start_date=body.start_date
    )
    db.commit()
    return ProjectOut.model_validate(project)


@router.get("/{template_id}/export")
def export_template(
    template_id: str, actor: CurrentActor, db: Db, response: Response
) -> templates.Content:
    """The template's document, to download and import elsewhere."""
    template = templates.get_template(db, actor, template_id)
    plain = re.sub(r"[^A-Za-z0-9]+", "-", template.name).strip("-") or "template"
    response.headers["Content-Disposition"] = (
        f'attachment; filename="{plain}.json"; '
        f"filename*=UTF-8''{quote(template.name, safe='')}.json"
    )
    return templates.content(template)
