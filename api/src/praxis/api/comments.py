"""Comments on tasks and projects (ORG-08)."""

from datetime import datetime

from fastapi import APIRouter, status
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.attachments import AttachmentOut
from praxis.api.deps import ChangeId, CurrentActor, Db
from praxis.domain import comments, offline, tasks

router = APIRouter(tags=["comments"])


class CommentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field("", description="Markdown; may be empty with files")
    attachment_ids: list[str] = Field([], description="Files uploaded for this comment")


class CommentPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: str = Field(description="Markdown")
    attachment_ids: list[str] | None = Field(
        None, description="The files the comment keeps or receives; left out: no change"
    )


class CommentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    task_id: str | None
    project_id: str | None = Field(description="Set for a comment on the project itself")
    content: str
    created_at: datetime
    updated_at: datetime
    attachments: list[AttachmentOut]


@router.get("/tasks/{task_id}/comments")
def list_task_comments(task_id: str, actor: CurrentActor, db: Db) -> list[CommentOut]:
    """Oldest first."""
    found = comments.list_comments(db, actor, task_id=task_id)
    return [CommentOut.model_validate(c) for c in found]


@router.post("/tasks/{task_id}/comments", status_code=status.HTTP_201_CREATED)
def add_task_comment(
    task_id: str, body: CommentIn, actor: CurrentActor, db: Db, change_id: ChangeId = None
) -> CommentOut:
    comment = comments.add_comment(
        db, actor, body.content, task_id=task_id, attachment_ids=body.attachment_ids
    )
    offline.remember(db, actor, change_id, tasks.get_task(db, actor, task_id))
    db.commit()
    return CommentOut.model_validate(comment)


@router.get("/projects/{project_id}/comments")
def list_project_comments(project_id: str, actor: CurrentActor, db: Db) -> list[CommentOut]:
    """Comments on the project itself, not on its tasks; oldest first."""
    found = comments.list_comments(db, actor, project_id=project_id)
    return [CommentOut.model_validate(c) for c in found]


@router.post("/projects/{project_id}/comments", status_code=status.HTTP_201_CREATED)
def add_project_comment(
    project_id: str, body: CommentIn, actor: CurrentActor, db: Db
) -> CommentOut:
    comment = comments.add_comment(
        db, actor, body.content, project_id=project_id, attachment_ids=body.attachment_ids
    )
    db.commit()
    return CommentOut.model_validate(comment)


@router.patch("/comments/{comment_id}")
def update_comment(comment_id: str, body: CommentPatch, actor: CurrentActor, db: Db) -> CommentOut:
    comment = comments.update_comment(db, actor, comment_id, body.content, body.attachment_ids)
    db.commit()
    return CommentOut.model_validate(comment)


@router.delete("/comments/{comment_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_comment(comment_id: str, actor: CurrentActor, db: Db) -> None:
    """Deletes the comment; it can be restored for 30 days."""
    comments.delete_comment(db, actor, comment_id)
    db.commit()


@router.post("/comments/{comment_id}/restore")
def restore_comment(comment_id: str, actor: CurrentActor, db: Db) -> CommentOut:
    comment = comments.restore_comment(db, actor, comment_id)
    db.commit()
    return CommentOut.model_validate(comment)
