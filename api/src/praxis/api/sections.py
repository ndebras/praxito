from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import SectionIn, SectionOut, SectionPatch, patch_fields
from praxis.domain import sections

router = APIRouter(prefix="/sections", tags=["sections"])


@router.get("")
def list_sections(
    actor: CurrentActor, db: Db, project_id: str | None = None, include_archived: bool = False
) -> list[SectionOut]:
    """Sections in their order, of one project or of all projects."""
    found = sections.list_sections(db, actor, project_id, include_archived=include_archived)
    return [SectionOut.model_validate(section) for section in found]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_section(body: SectionIn, actor: CurrentActor, db: Db) -> SectionOut:
    """Adds a section at the end of the project."""
    fields = body.model_dump(exclude_none=True)
    section = sections.create_section(
        db, actor, fields.pop("project_id"), fields.pop("name"), **fields
    )
    db.commit()
    return SectionOut.model_validate(section)


@router.patch("/{section_id}")
def update_section(section_id: str, body: SectionPatch, actor: CurrentActor, db: Db) -> SectionOut:
    section = sections.update_section(db, actor, section_id, **patch_fields(body, nullable=set()))
    db.commit()
    return SectionOut.model_validate(section)


class SectionMove(BaseModel):
    model_config = ConfigDict(extra="forbid")

    index: int = Field(ge=0, description="Position among the project's sections, from 0")


@router.post("/{section_id}/move")
def move_section(section_id: str, body: SectionMove, actor: CurrentActor, db: Db) -> SectionOut:
    section = sections.move_section(db, actor, section_id, body.index)
    db.commit()
    return SectionOut.model_validate(section)


@router.post("/{section_id}/archive")
def archive_section(section_id: str, actor: CurrentActor, db: Db) -> SectionOut:
    """Archives the section; its tasks are hidden with it."""
    section = sections.set_archived(db, actor, section_id, True)
    db.commit()
    return SectionOut.model_validate(section)


@router.post("/{section_id}/unarchive")
def unarchive_section(section_id: str, actor: CurrentActor, db: Db) -> SectionOut:
    section = sections.set_archived(db, actor, section_id, False)
    db.commit()
    return SectionOut.model_validate(section)


@router.delete("/{section_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_section(section_id: str, actor: CurrentActor, db: Db) -> None:
    """Deletes the section; its tasks go to the trash."""
    sections.delete_section(db, actor, section_id)
    db.commit()
