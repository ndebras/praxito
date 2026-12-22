import gzip
import hashlib
import json
import re
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest
from pydantic import SecretStr

from praxis.backup import cli
from praxis.backup.core import (
    BackupError,
    backup_name,
    database_path,
    expired,
    fetch_backup,
    fetch_files,
    list_backups,
    run_backup,
)
from praxis.backup.drive import FOLDER_MIME, DriveClient, DriveError, DriveFile
from praxis.settings import Settings

NOW = datetime(2026, 12, 21, 2, 30, tzinfo=UTC)


class FakeDrive:
    """In-memory Google Drive v3, enough for the requests DriveClient makes."""

    def __init__(self) -> None:
        self.files: dict[str, dict[str, Any]] = {}
        self.content: dict[str, bytes] = {}
        self.token_status = 200
        self.corrupt_md5 = False
        self.fail_delete = False
        self.counter = 0
        self.now = NOW
        self.pending: dict[str, Any] = {}

    def add(self, name: str, parent: str, created: datetime, mime: str = "application/gzip") -> str:
        self.counter += 1
        file_id = f"id{self.counter}"
        self.files[file_id] = {
            "id": file_id,
            "name": name,
            "mimeType": mime,
            "parents": [parent],
            "createdTime": created.isoformat().replace("+00:00", "Z"),
            "size": "0",
        }
        return file_id

    def handler(self, request: httpx.Request) -> httpx.Response:
        url = request.url
        if url.host == "oauth2.googleapis.com":
            if self.token_status != 200:
                return httpx.Response(self.token_status, json={"error": "invalid_grant"})
            return httpx.Response(200, json={"access_token": "token"})
        assert request.headers["authorization"] == "Bearer token"
        path = url.path
        if request.method == "GET" and path == "/drive/v3/files":
            return httpx.Response(200, json={"files": self.query(url.params["q"])})
        if request.method == "POST" and path == "/drive/v3/files":
            body = json.loads(request.content)
            file_id = self.add(body["name"], body["parents"][0], NOW, body["mimeType"])
            return httpx.Response(200, json={"id": file_id})
        if request.method == "POST" and path == "/upload/drive/v3/files":
            if request.url.params["uploadType"] == "resumable":
                self.pending = json.loads(request.content)
                return httpx.Response(200, headers={"location": "https://upload.test/session"})
            return self.upload(request)
        if request.method == "PUT" and url.host == "upload.test":
            data = request.read()
            assert int(request.headers["content-length"]) == len(data)
            return self.keep(self.pending, data)
        file_id = path.rsplit("/", 1)[-1]
        if request.method == "GET":
            return httpx.Response(200, content=self.content[file_id])
        if request.method == "DELETE":
            if self.fail_delete:
                return httpx.Response(403, json={"error": "forbidden"})
            del self.files[file_id]
            return httpx.Response(204)
        raise AssertionError(f"unexpected {request.method} {url}")

    def query(self, q: str) -> list[dict[str, Any]]:
        parent = re.search(r"'([^']+)' in parents", q)
        name = re.search(r"name = '([^']+)'", q)
        folders = f"mimeType = '{FOLDER_MIME}'" in q
        result = []
        for f in self.files.values():
            if parent and parent.group(1) not in f["parents"]:
                continue
            if name and f["name"] != name.group(1):
                continue
            if folders != (f["mimeType"] == FOLDER_MIME):
                continue
            result.append(f)
        return result

    def upload(self, request: httpx.Request) -> httpx.Response:
        boundary = request.headers["content-type"].split("boundary=")[1].encode()
        parts = request.content.split(b"--" + boundary)
        metadata = json.loads(parts[1].split(b"\r\n\r\n", 1)[1])
        data = parts[2].split(b"\r\n\r\n", 1)[1][: -len(b"\r\n")]
        return self.keep(metadata, data)

    def keep(self, metadata: dict[str, Any], data: bytes) -> httpx.Response:
        file_id = self.add(metadata["name"], metadata["parents"][0], self.now)
        self.content[file_id] = data
        md5 = "0" * 32 if self.corrupt_md5 else hashlib.md5(data).hexdigest()  # noqa: S324
        self.files[file_id].update(size=str(len(data)), md5Checksum=md5)
        return httpx.Response(200, json=self.files[file_id])


@pytest.fixture
def fake() -> FakeDrive:
    return FakeDrive()


@pytest.fixture
def drive(fake: FakeDrive) -> DriveClient:
    return DriveClient(
        "id", "secret", "refresh", httpx.Client(transport=httpx.MockTransport(fake.handler))
    )


@pytest.fixture
def settings(tmp_path: Path) -> Settings:
    database = tmp_path / "praxis.db"
    connection = sqlite3.connect(database)
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("CREATE TABLE tasks (title TEXT)")
    connection.execute("INSERT INTO tasks VALUES ('pay the electricity bill')")
    connection.commit()
    connection.close()
    return Settings(environment="prod", database_url=f"sqlite:///{database}")


def folder_ids(fake: FakeDrive) -> tuple[str, str]:
    root = next(f for f in fake.files.values() if f["name"] == "Praxis backups")
    env = next(f for f in fake.files.values() if f["name"] == "prod")
    return root["id"], env["id"]


def test_backup_uploads_a_compressed_consistent_copy(
    fake: FakeDrive, drive: DriveClient, settings: Settings
) -> None:
    result = run_backup(settings, drive, NOW)
    assert result.uploaded.name == "praxis-prod-20261221T023000Z.db.gz"
    root, env = folder_ids(fake)
    assert fake.files[root]["parents"] == ["root"]
    assert fake.files[env]["parents"] == [root]
    assert fake.files[result.uploaded.id]["parents"] == [env]

    restored = Path(settings.database_url.removeprefix("sqlite:///")).with_name("copy.db")
    restored.write_bytes(gzip.decompress(fake.content[result.uploaded.id]))
    rows = sqlite3.connect(restored).execute("SELECT title FROM tasks").fetchall()
    assert rows == [("pay the electricity bill",)]


def test_folders_are_reused(fake: FakeDrive, drive: DriveClient, settings: Settings) -> None:
    run_backup(settings, drive, NOW)
    run_backup(settings, drive, NOW + timedelta(days=1))
    folders = [f for f in fake.files.values() if f["mimeType"] == FOLDER_MIME]
    assert len(folders) == 2


def test_retention_deletes_backups_older_than_ten_days(
    fake: FakeDrive, drive: DriveClient, settings: Settings
) -> None:
    run_backup(settings, drive, NOW)
    _, env = folder_ids(fake)
    old = fake.add("praxis-prod-20261210T023000Z.db.gz", env, NOW - timedelta(days=11))
    recent = fake.add("praxis-prod-20261212T023000Z.db.gz", env, NOW - timedelta(days=9))
    other = fake.add("notes.txt", env, NOW - timedelta(days=30), "text/plain")

    result = run_backup(settings, drive, NOW)

    assert [f.id for f in result.deleted] == [old]
    assert recent in fake.files and other in fake.files


def test_newest_backup_is_kept_whatever_its_age(fake: FakeDrive) -> None:
    files = [
        DriveFile("a", "praxis-prod-20260101T000000Z.db.gz", NOW - timedelta(days=60), 1),
        DriveFile("b", "praxis-prod-20260102T000000Z.db.gz", NOW - timedelta(days=59), 1),
    ]
    assert [f.id for f in expired(files, 10, NOW)] == ["a"]


def test_failed_delete_is_retried_next_time(
    fake: FakeDrive, drive: DriveClient, settings: Settings
) -> None:
    run_backup(settings, drive, NOW)
    _, env = folder_ids(fake)
    old = fake.add("praxis-prod-20261201T023000Z.db.gz", env, NOW - timedelta(days=20))
    fake.fail_delete = True
    assert run_backup(settings, drive, NOW).deleted == []
    assert old in fake.files


def test_upload_corruption_is_detected(
    fake: FakeDrive, drive: DriveClient, settings: Settings
) -> None:
    fake.corrupt_md5 = True
    with pytest.raises(BackupError, match="MD5"):
        run_backup(settings, drive, NOW)


def test_refused_refresh_token(fake: FakeDrive, drive: DriveClient, settings: Settings) -> None:
    fake.token_status = 400
    with pytest.raises(DriveError, match="Authorize again"):
        run_backup(settings, drive, NOW)


def test_missing_database(drive: DriveClient, tmp_path: Path) -> None:
    settings = Settings(environment="prod", database_url=f"sqlite:///{tmp_path}/none.db")
    with pytest.raises(BackupError, match="not found"):
        run_backup(settings, drive, NOW)


def test_corrupt_database_is_not_uploaded(
    fake: FakeDrive, drive: DriveClient, tmp_path: Path
) -> None:
    (tmp_path / "bad.db").write_bytes(b"not a database" * 100)
    settings = Settings(environment="prod", database_url=f"sqlite:///{tmp_path}/bad.db")
    with pytest.raises((BackupError, sqlite3.DatabaseError)):
        run_backup(settings, drive, NOW)
    assert not [f for f in fake.files.values() if f["name"].endswith(".gz")]


def test_database_path_needs_a_sqlite_file() -> None:
    with pytest.raises(BackupError):
        database_path(Settings(database_url="sqlite://"))
    with pytest.raises(BackupError):
        database_path(Settings(database_url="postgresql://localhost/praxis"))


def test_backup_name_is_utc() -> None:
    from zoneinfo import ZoneInfo

    brussels = datetime(2026, 7, 1, 5, 30, tzinfo=ZoneInfo("Europe/Brussels"))
    assert backup_name("dev", brussels) == "praxis-dev-20260701T033000Z.db.gz"


def test_fetch_newest_and_named_backup(
    fake: FakeDrive, drive: DriveClient, settings: Settings, tmp_path: Path
) -> None:
    fake.now = NOW - timedelta(days=1)
    first = run_backup(settings, drive, fake.now).uploaded
    fake.now = NOW
    second = run_backup(settings, drive, NOW).uploaded
    assert [b.name for b in list_backups(settings, drive)] == [second.name, first.name]

    target = tmp_path / "restored.db"
    assert fetch_backup(settings, drive, None, target).name == second.name
    assert fetch_backup(settings, drive, first.name, target).name == first.name
    assert sqlite3.connect(target).execute("SELECT count(*) FROM tasks").fetchone() == (1,)
    with pytest.raises(BackupError, match="no backup named"):
        fetch_backup(settings, drive, "praxis-prod-20000101T000000Z.db.gz", target)


def test_fetch_without_backups(drive: DriveClient, settings: Settings, tmp_path: Path) -> None:
    with pytest.raises(BackupError, match="no backup in Drive"):
        fetch_backup(settings, drive, None, tmp_path / "x.db")


def test_cli_needs_the_google_secrets(
    settings: Settings, capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(["run"], settings) == 1
    assert "PRAXIS_GDRIVE_REFRESH_TOKEN" in capsys.readouterr().err


def test_cli_commands(
    drive: DriveClient,
    settings: Settings,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setattr(cli, "drive_client", lambda _settings: drive)
    assert cli.main(["run"], settings) == 0
    assert "uploaded, 0 expired" in capsys.readouterr().out
    assert cli.main(["list"], settings) == 0
    name = capsys.readouterr().out.split("\t")[0]
    assert name.startswith("praxis-prod-")
    assert cli.main(["fetch", str(tmp_path / "a.db")], settings) == 0
    assert cli.main(["fetch", name, str(tmp_path / "b.db")], settings) == 0
    assert (tmp_path / "b.db").stat().st_size > 0
    assert cli.main(["fetch", "nope.db.gz", str(tmp_path / "c.db")], settings) == 1


def test_cli_builds_a_client_from_settings() -> None:
    settings = Settings(
        gdrive_client_id="id",
        gdrive_client_secret="s",  # noqa: S106 - test value
        gdrive_refresh_token="r",  # noqa: S106 - test value
    )
    assert isinstance(cli.drive_client(settings), DriveClient)


def test_attached_files_are_archived_and_put_back(
    fake: FakeDrive,
    drive: DriveClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    empty = run_backup(settings, drive, NOW - timedelta(days=1))
    assert empty.files is None
    assert fetch_files(settings, drive, empty.uploaded.name) is None

    folder = settings.attachments_path
    folder.mkdir()
    kept, lost = folder / ("A" * 26), folder / ("B" * 26)
    kept.write_bytes(b"kept")
    lost.write_bytes(b"lost")
    (folder / "notes.txt").write_text("not ours")
    _, env = folder_ids(fake)
    old = fake.add("praxis-prod-20261201T023000Z.files.tar", env, NOW - timedelta(days=20))

    result = run_backup(settings, drive, NOW)
    assert result.files is not None
    assert result.files.name == "praxis-prod-20261221T023000Z.files.tar"
    assert [f.id for f in result.deleted] == [old]
    assert sorted(p.name for p in folder.parent.iterdir()) == ["attachments", "praxis.db"]
    assert result.files.name not in [b.name for b in list_backups(settings, drive)]

    lost.unlink()
    kept.write_bytes(b"still here")
    monkeypatch.setattr(cli, "drive_client", lambda _settings: drive)
    assert cli.main(["fetch-files", result.uploaded.name], settings) == 0
    assert capsys.readouterr().out == "1 file(s) put back\n"
    assert (lost.read_bytes(), kept.read_bytes()) == (b"lost", b"still here")

    fake.content[result.files.id] = b"damaged"
    with pytest.raises(BackupError, match="MD5"):
        fetch_files(settings, drive, result.uploaded.name)


def test_a_successful_backup_tells_the_supervision(
    drive: DriveClient,
    settings: Settings,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    called: list[str] = []

    def get(url: str, **_: Any) -> httpx.Response:
        called.append(url)
        return httpx.Response(404, request=httpx.Request("GET", url))

    monkeypatch.setattr(cli, "drive_client", lambda _settings: drive)
    monkeypatch.setattr(httpx, "get", get)
    told = settings.model_copy(update={"backup_ping_url": SecretStr("https://kuma.test/push/x")})
    assert cli.main(["run"], told) == 0  # a deaf supervision is not a failed backup
    assert called == ["https://kuma.test/push/x"]
    shown = capsys.readouterr()
    assert "HTTPStatusError" in shown.err and "kuma.test" not in shown.err + shown.out
