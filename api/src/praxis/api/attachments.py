"""Files attached to comments (ORG-09): upload, then download."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field

from praxis.api.deps import CurrentActor, Db
from praxis.domain import attachments
from praxis.settings import get_settings

router = APIRouter(tags=["attachments"])

# The only types shown by the browser itself: the others could run scripts on our origin
# (HTML, SVG), so they are always downloaded.
SHOWN = {"image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"}


class AttachmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    mime_type: str
    size: int = Field(description="In bytes")
    created_at: datetime


async def file_body(request: Request) -> bytes:
    """The request body, given up as soon as it is over the limit."""
    settings = get_settings()
    announced = request.headers.get("content-length", "")
    if announced.isdigit():
        attachments.check_size(settings, int(announced))
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        attachments.check_size(settings, len(data))
    return bytes(data)


@router.post(
    "/attachments",
    status_code=status.HTTP_201_CREATED,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"application/octet-stream": {"schema": {"type": "string"}}},
        }
    },
)
def upload(
    request: Request,
    actor: CurrentActor,
    db: Db,
    data: Annotated[bytes, Depends(file_body)],
    name: Annotated[str, Query(description="File name")],
) -> AttachmentOut:
    """Uploads a file: its bytes are the request body, its type the Content-Type header.
    Then give its id in the `attachment_ids` of a comment; unused, it goes after a day."""
    mime_type = request.headers.get("content-type", "")
    found = attachments.store(db, actor, get_settings(), name, mime_type, data)
    db.commit()
    return AttachmentOut.model_validate(found)


@router.get(
    "/attachments/{attachment_id}",
    response_class=FileResponse,
    responses={200: {"content": {"application/octet-stream": {}}}},
)
def download(
    attachment_id: str, actor: CurrentActor, db: Db, download: bool = False
) -> FileResponse:
    """The file. Images are shown by the browser unless `download` is true."""
    found = attachments.get_attachment(db, actor, attachment_id)
    shown = found.mime_type in SHOWN and not download
    return FileResponse(
        attachments.file_of(get_settings(), found),
        media_type=found.mime_type,
        filename=found.name,
        content_disposition_type="inline" if shown else "attachment",
        headers={
            # A file never changes; the browser of the signed-in user may keep it.
            "Cache-Control": "private, max-age=31536000, immutable",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )
