"""Files attached to comments (ORG-09).

A file is uploaded first, on its own, then named by the comment that carries it. Its
content is kept next to the database, in `attachments/<id>`, and never changes: this
makes backups and restores simple. An upload that no comment took, or that was removed
from its comment, goes after a day.
"""

import re
from collections.abc import Sequence
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.db import ID_LENGTH, new_id, utcnow
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import Attachment
from praxis.settings import Settings

NAME_MAX = 200
PER_COMMENT = 10
UNUSED = timedelta(days=1)
# Names of the files in the attachments folder; anything else there is left alone.
FILE_ID = re.compile(rf"[0-9A-Z]{{{ID_LENGTH}}}")
MIME_TYPE = re.compile(r"[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*")


def _clean_name(name: str) -> str:
    """The last part of a path, without control characters, its extension kept."""
    name = re.split(r"[/\\]", name)[-1]
    name = "".join(c for c in name if c.isprintable()).strip()
    if name in ("", ".", ".."):
        raise InvalidError("the file has no name", field="name", expected="a file name")
    suffix = Path(name).suffix[:20]
    return name if len(name) <= NAME_MAX else name[: NAME_MAX - len(suffix)] + suffix


def check_size(settings: Settings, size: int) -> None:
    if size > settings.attachment_max_bytes:
        raise InvalidError(
            f"the file is larger than {settings.attachment_max_mb} MB",
            field="file",
            expected=f"at most {settings.attachment_max_mb} MB",
        )


def store(
    session: Session,
    actor: Actor,
    settings: Settings,
    name: str,
    mime_type: str,
    data: bytes,
    *,
    attachment_id: str | None = None,
) -> Attachment:
    """Keeps a file, on no comment yet; its id may be chosen beforehand."""
    if not data:
        raise InvalidError("the file is empty", field="file", expected="a file with some content")
    check_size(settings, len(data))
    mime_type = mime_type.split(";")[0].strip().lower()
    if len(mime_type) > 100 or not MIME_TYPE.fullmatch(mime_type):
        mime_type = "application/octet-stream"
    attachment = Attachment(
        id=attachment_id or new_id(),
        owner_id=actor.user_id,
        name=_clean_name(name),
        mime_type=mime_type,
        size=len(data),
    )
    folder = settings.attachments_path
    folder.mkdir(mode=0o700, exist_ok=True)
    # Under its final name only once complete.
    partial = folder / f"{attachment.id}.part"
    partial.write_bytes(data)
    partial.replace(folder / attachment.id)
    session.add(attachment)
    session.flush()
    return attachment


def get_attachment(session: Session, actor: Actor, attachment_id: str) -> Attachment:
    attachment = session.get(Attachment, attachment_id)
    if attachment is None or attachment.owner_id != actor.user_id:
        raise NotFoundError(f"attachment {attachment_id} not found", field="attachment_id")
    return attachment


def file_of(settings: Settings, attachment: Attachment) -> Path:
    path = settings.attachments_path / attachment.id
    if not path.is_file():
        raise NotFoundError(f"the file of {attachment.name!r} is missing", field="attachment_id")
    return path


def take(
    session: Session, actor: Actor, attachment_ids: Sequence[str], comment_id: str | None = None
) -> list[Attachment]:
    """The files a comment names: uploaded and still free, or already its own."""
    ids = list(dict.fromkeys(attachment_ids))
    if len(ids) > PER_COMMENT:
        raise InvalidError(
            f"a comment has at most {PER_COMMENT} files",
            field="attachment_ids",
            expected=f"at most {PER_COMMENT} files",
        )
    found = [get_attachment(session, actor, i) for i in ids]
    for attachment in found:
        if attachment.comment_id not in (None, comment_id):
            raise InvalidError(
                f"{attachment.name!r} is already on another comment",
                field="attachment_ids",
                expected="files uploaded for this comment",
            )
    return sorted(found, key=lambda a: a.id)


def purge_unused(session: Session, now: datetime | None = None) -> int:
    """Forgets the files on no comment for a day (run by the worker)."""
    limit = (now or utcnow()) - UNUSED
    old = list(
        session.scalars(
            select(Attachment).where(Attachment.comment_id.is_(None), Attachment.updated_at < limit)
        )
    )
    for attachment in old:
        session.delete(attachment)
    session.flush()
    return len(old)


def sweep_files(session: Session, settings: Settings, now: datetime | None = None) -> int:
    """Deletes the files that no attachment names any more, whatever removed it (purge,
    deleted project…). Recent files are left: their upload may not be recorded yet."""
    folder = settings.attachments_path
    if not folder.is_dir():
        return 0
    limit = ((now or utcnow()) - UNUSED).timestamp()
    old = [f for f in folder.iterdir() if f.is_file() and f.stat().st_mtime < limit]
    known = set(session.scalars(select(Attachment.id)))
    count = 0
    for file in old:
        if FILE_ID.fullmatch(file.name.removesuffix(".part")) and file.name not in known:
            file.unlink(missing_ok=True)
            count += 1
    return count
