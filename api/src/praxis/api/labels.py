from fastapi import APIRouter, status

from praxis.api.deps import CurrentActor, Db
from praxis.api.schemas import LabelIn, LabelOut, LabelPatch, patch_fields
from praxis.domain import labels

router = APIRouter(prefix="/labels", tags=["labels"])


@router.get("")
def list_labels(actor: CurrentActor, db: Db) -> list[LabelOut]:
    return [LabelOut.model_validate(label) for label in labels.list_labels(db, actor)]


@router.post("", status_code=status.HTTP_201_CREATED)
def create_label(body: LabelIn, actor: CurrentActor, db: Db) -> LabelOut:
    fields = body.model_dump(exclude_none=True)
    label = labels.create_label(db, actor, fields.pop("name"), **fields)
    db.commit()
    return LabelOut.model_validate(label)


@router.patch("/{label_id}")
def update_label(label_id: str, body: LabelPatch, actor: CurrentActor, db: Db) -> LabelOut:
    label = labels.update_label(db, actor, label_id, **patch_fields(body, nullable=set()))
    db.commit()
    return LabelOut.model_validate(label)


@router.delete("/{label_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_label(label_id: str, actor: CurrentActor, db: Db) -> None:
    """Deletes the label; its tasks keep existing without it."""
    labels.delete_label(db, actor, label_id)
    db.commit()
