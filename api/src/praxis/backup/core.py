"""Backups of the SQLite database to Google Drive (docs/backups.md).

`run_backup` takes a consistent online copy of the database (SQLite backup API,
safe with WAL and a running app), checks it, compresses it with gzip and uploads
it to `<backup_drive_folder>/<environment>/`. Backups are not encrypted (decided by
Nicolas). Then backups older than the retention period are deleted from Drive; the
newest one is always kept, so a long outage never leaves the folder empty.
"""

import gzip
import hashlib
import logging
import re
import shutil
import sqlite3
import tempfile
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.engine import make_url

from praxis.backup.drive import DriveClient, DriveError, DriveFile
from praxis.settings import Settings

log = logging.getLogger("praxis.backup")

BACKUP_NAME = re.compile(r"^praxis-(?P<env>[a-z]+)-(?P<stamp>\d{8}T\d{6}Z)\.db\.gz$")
GZIP_MIME = "application/gzip"


class BackupError(RuntimeError):
    pass


@dataclass(frozen=True)
class BackupResult:
    uploaded: DriveFile
    deleted: list[DriveFile]


def database_path(settings: Settings) -> Path:
    url = make_url(settings.database_url)
    if url.get_backend_name() != "sqlite" or not url.database or url.database == ":memory:":
        raise BackupError(f"backups need a SQLite file database, not {settings.database_url}")
    return Path(url.database)


def backup_name(environment: str, now: datetime) -> str:
    return f"praxis-{environment}-{now.astimezone(UTC):%Y%m%dT%H%M%SZ}.db.gz"


def check_database(path: Path) -> None:
    """Fail unless `path` is a sound SQLite database."""
    connection = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    try:
        result = connection.execute("PRAGMA integrity_check").fetchone()
    except sqlite3.DatabaseError as error:
        raise BackupError(f"{path.name} is not a SQLite database: {error}") from error
    finally:
        connection.close()
    if result is None or result[0] != "ok":
        raise BackupError(f"integrity check of {path.name} failed: {result}")


def snapshot(database: Path, destination: Path) -> None:
    """Consistent copy of a live database, gzip-compressed, checked before compression."""
    if not database.is_file():
        raise BackupError(f"database {database} not found")
    copy = destination.with_suffix(".tmp")
    # Not read-only: a reader of a WAL database may need to create its -shm file.
    source = sqlite3.connect(database)
    target = sqlite3.connect(copy)
    try:
        source.backup(target)
    finally:
        target.close()
        source.close()
    try:
        check_database(copy)
        with copy.open("rb") as raw, gzip.open(destination, "wb", compresslevel=9) as packed:
            shutil.copyfileobj(raw, packed)
    finally:
        copy.unlink(missing_ok=True)


def environment_folder(drive: DriveClient, settings: Settings) -> str:
    root = drive.ensure_folder(settings.backup_drive_folder)
    return drive.ensure_folder(settings.environment, parent=root)


def expired(files: list[DriveFile], retention_days: int, now: datetime) -> list[DriveFile]:
    """Backups older than the retention period, except the newest backup."""
    backups = sorted(
        (f for f in files if BACKUP_NAME.match(f.name)), key=lambda f: f.created, reverse=True
    )
    limit = now - timedelta(days=retention_days)
    return [f for f in backups[1:] if f.created < limit]


def run_backup(settings: Settings, drive: DriveClient, now: datetime | None = None) -> BackupResult:
    now = now or datetime.now(UTC)
    database = database_path(settings)
    folder = environment_folder(drive, settings)
    with tempfile.TemporaryDirectory(prefix="praxis-backup-") as work:
        archive = Path(work) / backup_name(settings.environment, now)
        snapshot(database, archive)
        md5 = hashlib.md5(archive.read_bytes(), usedforsecurity=False).hexdigest()
        uploaded = drive.upload(archive, folder, GZIP_MIME)
    if uploaded.md5 is not None and uploaded.md5 != md5:
        raise BackupError(f"{uploaded.name} was corrupted on upload (MD5 mismatch)")
    log.info("uploaded %s (%d bytes)", uploaded.name, uploaded.size)

    deleted: list[DriveFile] = []
    for old in expired(drive.list_files(folder), settings.backup_retention_days, now):
        try:
            drive.delete(old.id)
        except DriveError as error:  # retried at the next backup
            log.warning("could not delete %s: %s", old.name, error)
            continue
        deleted.append(old)
        log.info("deleted %s (older than %d days)", old.name, settings.backup_retention_days)
    return BackupResult(uploaded=uploaded, deleted=deleted)


def list_backups(settings: Settings, drive: DriveClient) -> list[DriveFile]:
    files = drive.list_files(environment_folder(drive, settings))
    return [f for f in files if BACKUP_NAME.match(f.name)]


def fetch_backup(
    settings: Settings, drive: DriveClient, name: str | None, destination: Path
) -> DriveFile:
    """Download a backup (the newest if `name` is None), uncompressed and checked."""
    backups = list_backups(settings, drive)
    chosen = backups[0] if backups and name is None else None
    if name is not None:
        chosen = next((f for f in backups if f.name == name), None)
    if chosen is None:
        raise BackupError(f"no backup named {name}" if name else "no backup in Drive")
    with tempfile.TemporaryDirectory(prefix="praxis-restore-") as work:
        archive = Path(work) / chosen.name
        drive.download(chosen.id, archive)
        with gzip.open(archive, "rb") as packed, destination.open("wb") as raw:
            shutil.copyfileobj(packed, raw)
    check_database(destination)
    return chosen
