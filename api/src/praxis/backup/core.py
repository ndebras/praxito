"""Backups of the SQLite database to Google Drive (docs/backups.md).

`run_backup` takes a consistent online copy of the database (SQLite backup API,
safe with WAL and a running app), checks it, compresses it with gzip and uploads
it to `<backup_drive_folder>/<environment>/`. Backups are not encrypted.
The files attached to comments, if any, follow in a second archive of the same date
(`.files.tar`): the whole folder every time. Then backups older than the retention
period are deleted from Drive; the newest one is always kept, so a long outage never
leaves the folder empty.
"""

import gzip
import hashlib
import logging
import re
import shutil
import sqlite3
import tarfile
import tempfile
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.engine import make_url

from praxis.backup.drive import DriveClient, DriveError, DriveFile
from praxis.domain.attachments import FILE_ID
from praxis.settings import Settings

log = logging.getLogger("praxis.backup")

BACKUP_NAME = re.compile(r"^praxis-(?P<env>[a-z]+)-(?P<stamp>\d{8}T\d{6}Z)\.db\.gz$")
FILES_NAME = re.compile(r"^praxis-(?P<env>[a-z]+)-(?P<stamp>\d{8}T\d{6}Z)\.files\.tar$")
GZIP_MIME = "application/gzip"
TAR_MIME = "application/x-tar"


class BackupError(RuntimeError):
    pass


@dataclass(frozen=True)
class BackupResult:
    uploaded: DriveFile
    deleted: list[DriveFile]
    files: DriveFile | None = None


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


def files_name(database_backup: str) -> str:
    """Name of the archive of attached files that goes with a database backup."""
    return database_backup.removesuffix(".db.gz") + ".files.tar"


def _md5(path: Path) -> str:
    with path.open("rb") as content:
        return hashlib.file_digest(content, lambda: hashlib.md5(usedforsecurity=False)).hexdigest()


def _check_upload(uploaded: DriveFile, path: Path) -> None:
    if uploaded.md5 is not None and uploaded.md5 != _md5(path):
        raise BackupError(f"{uploaded.name} was corrupted on upload (MD5 mismatch)")
    log.info("uploaded %s (%d bytes)", uploaded.name, uploaded.size)


def backup_files(
    settings: Settings, drive: DriveClient, folder: str, name: str
) -> DriveFile | None:
    """Archive of every attached file; None when there is none. Taken after the database
    copy, so that it holds every file the copy names."""
    source = settings.attachments_path
    names = (
        sorted(f.name for f in source.iterdir() if FILE_ID.fullmatch(f.name))
        if (source.is_dir())
        else []
    )
    if not names:
        return None
    # Next to the database rather than in /tmp, which may be in memory; a file left by an
    # interrupted backup is replaced by the next one.
    work = source.parent / "attachments-backup"
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(mode=0o700)
    try:
        archive = work / name
        with tarfile.open(archive, "w") as tar:
            for file in names:
                try:
                    tar.add(source / file, arcname=file)
                except FileNotFoundError:  # purged meanwhile
                    log.warning("attached file %s is gone", file)
        uploaded = drive.upload_large(archive, folder, TAR_MIME)
        _check_upload(uploaded, archive)
    finally:
        shutil.rmtree(work, ignore_errors=True)
    return uploaded


def expired(
    files: list[DriveFile],
    retention_days: int,
    now: datetime,
    pattern: re.Pattern[str] = BACKUP_NAME,
) -> list[DriveFile]:
    """Backups older than the retention period, except the newest backup."""
    backups = sorted(
        (f for f in files if pattern.match(f.name)), key=lambda f: f.created, reverse=True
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
        uploaded = drive.upload(archive, folder, GZIP_MIME)
        _check_upload(uploaded, archive)
    files = backup_files(settings, drive, folder, files_name(uploaded.name))

    deleted: list[DriveFile] = []
    present = drive.list_files(folder)
    days = settings.backup_retention_days
    for old in expired(present, days, now) + expired(present, days, now, FILES_NAME):
        try:
            drive.delete(old.id)
        except DriveError as error:  # retried at the next backup
            log.warning("could not delete %s: %s", old.name, error)
            continue
        deleted.append(old)
        log.info("deleted %s (older than %d days)", old.name, days)
    return BackupResult(uploaded=uploaded, deleted=deleted, files=files)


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


def fetch_files(settings: Settings, drive: DriveClient, database_backup: str) -> int | None:
    """Puts back the attached files of a backup that are missing here, and returns how many;
    None when that backup has none. Files never change, so those present are kept: this can
    run at any time, before or after the database is restored."""
    wanted = files_name(database_backup)
    found = drive.list_files(environment_folder(drive, settings))
    chosen = next((f for f in found if f.name == wanted), None)
    if chosen is None:
        return None
    target = settings.attachments_path
    target.mkdir(mode=0o700, exist_ok=True)
    count = 0
    with tempfile.TemporaryDirectory(prefix="attachments-restore-", dir=target.parent) as work:
        archive = Path(work) / chosen.name
        drive.download(chosen.id, archive)
        if chosen.md5 is not None and chosen.md5 != _md5(archive):
            raise BackupError(f"{chosen.name} was corrupted on download (MD5 mismatch)")
        with tarfile.open(archive) as tar:
            for member in tar:
                if not member.isfile() or not FILE_ID.fullmatch(member.name):
                    raise BackupError(f"unexpected {member.name!r} in {chosen.name}")
                if (target / member.name).exists():
                    continue
                tar.extract(member, work, filter="data")
                (Path(work) / member.name).replace(target / member.name)
                count += 1
    return count
