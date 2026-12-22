"""Files attached from Claude (ORG-09): sent in the tool call, or through an upload link.

A file in a tool call is written out by the model, so this suits short ones only. For the
others, the tool gives a link that takes the bytes from a script (`curl -T`). The link is
signed, names one target and one file, and works once, for a few minutes: it needs no
other credentials.
"""

import base64
import binascii
import mimetypes
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from itsdangerous import BadSignature, URLSafeTimedSerializer
from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult
from pydantic import Field
from sqlalchemy.orm import Session

from praxis.api.attachments import file_body
from praxis.api.deps import Db
from praxis.db import new_id
from praxis.domain import attachments, comments, projects, tasks, views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError
from praxis.mcp import oauth
from praxis.mcp.common import comment_json, write
from praxis.mcp.write import IdempotencyKey
from praxis.models import Attachment, Comment
from praxis.settings import get_settings

LINK_MINUTES = 15

router = APIRouter()


class UploadLinks:
    """Makes and reads the signed links of one server."""

    def __init__(self, base_url: str, signing_key: str):
        self.base_url = base_url.rstrip("/")
        self.serializer = URLSafeTimedSerializer(signing_key, salt="praxis-mcp-upload")

    def make(self, payload: dict[str, Any]) -> str:
        return f"{self.base_url}/mcp-upload/{self.serializer.dumps(payload)}"

    def read(self, token: str) -> dict[str, Any] | None:
        try:
            payload: dict[str, Any] = self.serializer.loads(token, max_age=LINK_MINUTES * 60)
        except BadSignature:  # also raised once expired
            return None
        return payload


# Set by the web app; over stdio nothing listens for uploads.
_links: UploadLinks | None = None


def use_links(links: UploadLinks | None) -> None:
    global _links
    _links = links


def _attach(
    session: Session,
    actor: Actor,
    data: bytes,
    *,
    name: str,
    comment: str,
    task_id: str | None,
    project_id: str | None,
    attachment_id: str | None = None,
) -> Comment:
    mime_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
    file = attachments.store(
        session, actor, get_settings(), name, mime_type, data, attachment_id=attachment_id
    )
    return comments.add_comment(
        session, actor, comment, task_id=task_id, project_id=project_id, attachment_ids=[file.id]
    )


def _decode(content: str) -> bytes:
    try:
        return base64.b64decode("".join(content.split()), validate=True)
    except (binascii.Error, ValueError):
        raise InvalidError(
            "the content is not valid base64", field="content_base64", expected="standard base64"
        ) from None


def add_attachment(
    name: Annotated[
        str, Field(max_length=500, description="File name with its extension: 'quote.pdf'")
    ],
    task_id: Annotated[str | None, Field(description="Task id")] = None,
    project: Annotated[
        str | None, Field(description="Project id or exact name, instead of a task")
    ] = None,
    text: Annotated[
        str | None, Field(description="Content of a text file (Markdown, CSV, code…), as it is")
    ] = None,
    content_base64: Annotated[
        str | None, Field(description="Content of any other small file, in base64")
    ] = None,
    comment: Annotated[
        str,
        Field(max_length=comments.CONTENT_MAX, description="Markdown shown with the file"),
    ] = "",
    idempotency_key: IdempotencyKey = None,
) -> CallToolResult:
    """Attaches a file to a task, or to a project: it shows in a new comment there.
    Give text for a text file, or content_base64 for another file under about 20 KB.
    For a larger file, or one that is on disk, give neither: nothing is attached yet, and
    the answer holds an upload_url to send the file to from a shell, once, with
    `curl -T <file> <upload_url>`. Never shorten or invent the content of a file.
    Remove one with delete_object type=comment.
    """
    if text is not None and content_base64 is not None:
        raise ToolError("give text or content_base64, not both")

    def change(session: Session, actor: Actor) -> tuple[str, Any]:
        project_id = projects.resolve_project(session, actor, project).id if project else None
        # Checks the target first, so that a wrong one leaves no file behind.
        comments.list_comments(session, actor, task_id=task_id, project_id=project_id)
        target = (
            tasks.get_task(session, actor, task_id).content
            if task_id
            else projects.get_project(session, actor, project_id or "").name
        )
        if text is None and content_base64 is None:
            if _links is None:
                raise InvalidError("the file has no content", expected="text or content_base64")
            url = _links.make(
                {
                    "id": new_id(),
                    "user": actor.user_id,
                    "client": actor.client,
                    "name": name,
                    "comment": comment,
                    "task_id": task_id,
                    "project_id": project_id,
                }
            )
            limit = get_settings().attachment_max_mb
            data = {"upload_url": url, "minutes": LINK_MINUTES, "max_mb": limit, "on": target}
            return (
                f"Nothing attached yet: send {name!r} to upload_url with curl -T, "
                f"within {LINK_MINUTES} minutes.",
                data,
            )
        content = text.encode() if text is not None else _decode(content_base64 or "")
        added = _attach(
            session,
            actor,
            content,
            name=name,
            comment=comment,
            task_id=task_id,
            project_id=project_id,
        )
        data = comment_json(added, views.user_zone(session, actor)) | {"on": target}
        return f"File {added.attachments[0].name!r} attached to {target!r}.", data

    return write(oauth.SCOPE_WRITE, "add_attachment", idempotency_key, change)


@router.put("/mcp-upload/{token}", status_code=status.HTTP_201_CREATED, include_in_schema=False)
def upload(
    token: str, request: Request, db: Db, data: Annotated[bytes, Depends(file_body)]
) -> dict[str, Any]:
    """Takes the file of a link given by add_attachment."""
    links: UploadLinks = request.app.state.mcp_uploads
    payload = links.read(token)
    if payload is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "this upload link is invalid or expired")
    if db.get(Attachment, payload["id"]) is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "this upload link was already used")
    actor = Actor(user_id=payload["user"], origin="mcp", client=payload["client"])
    added = _attach(
        db,
        actor,
        data,
        name=payload["name"],
        comment=payload["comment"],
        task_id=payload["task_id"],
        project_id=payload["project_id"],
        attachment_id=payload["id"],
    )
    result = {"attached": added.attachments[0].name, "size": len(data), "comment_id": added.id}
    db.commit()
    return result
