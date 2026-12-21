import os
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis import worker
from praxis.db import utcnow
from praxis.models import Attachment
from praxis.settings import get_settings


def upload(
    client: TestClient, name: str, data: bytes = b"data", mime: str = "text/plain"
) -> dict[str, Any]:
    response = client.post(
        "/api/v1/attachments", params={"name": name}, content=data, headers={"Content-Type": mime}
    )
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


@pytest.fixture
def comments_url(client: TestClient) -> str:
    task = client.post("/api/v1/tasks", json={"content": "Paint"}).json()
    return f"/api/v1/tasks/{task['id']}/comments"


def test_files_of_a_comment(client: TestClient, comments_url: str) -> None:
    photo = upload(client, "C:\\pics\\é té.png", b"png", "image/png")
    page = upload(client, "a.html", b"<script>", "text/html; charset=utf-8")
    assert (photo["name"], photo["size"], photo["mime_type"]) == ("é té.png", 3, "image/png")
    assert page["mime_type"] == "text/html"

    assert client.post(comments_url, json={"content": ""}).status_code == 422
    ids = [photo["id"], page["id"]]
    comment = client.post(comments_url, json={"attachment_ids": ids}).json()
    assert [a["id"] for a in comment["attachments"]] == ids

    shown = client.get(f"/api/v1/attachments/{photo['id']}")
    assert shown.content == b"png"
    assert shown.headers["content-type"] == "image/png"
    assert shown.headers["content-disposition"].startswith("inline")
    assert "sandbox" in shown.headers["content-security-policy"]
    # Anything that could run on our origin is only downloaded.
    for url in (f"{page['id']}", f"{photo['id']}?download=true"):
        kept = client.get(f"/api/v1/attachments/{url}")
        assert kept.headers["content-disposition"].startswith("attachment")
        assert kept.headers["x-content-type-options"] == "nosniff"

    # A file belongs to one comment only.
    other = client.post(comments_url, json={"content": "x", "attachment_ids": ids[:1]})
    assert other.status_code == 422

    url = f"/api/v1/comments/{comment['id']}"
    assert client.patch(url, json={"content": "", "attachment_ids": []}).status_code == 422
    fewer = client.patch(url, json={"content": "", "attachment_ids": ids[:1]}).json()
    assert [a["id"] for a in fewer["attachments"]] == ids[:1]
    assert fewer["updated_at"] > fewer["created_at"]
    back = client.patch(url, json={"content": "Both", "attachment_ids": ids}).json()
    assert len(back["attachments"]) == 2
    same = client.patch(url, json={"content": "Text only"}).json()
    assert len(same["attachments"]) == 2
    [synced] = client.get("/api/v1/export").json()["comments"]
    assert [a["name"] for a in synced["attachments"]] == ["é té.png", "a.html"]


def test_refused_files(client: TestClient, comments_url: str) -> None:
    def status(name: str, data: bytes) -> int:
        url = "/api/v1/attachments"
        return client.post(url, params={"name": name}, content=data).status_code

    limit = get_settings().attachment_max_bytes
    assert limit == 5 * 1024 * 1024
    assert status("big.bin", b"x" * (limit + 1)) == 422
    assert status("just.bin", b"x" * limit) == 201
    assert status("empty.txt", b"") == 422
    assert status("dir/", b"x") == 422
    chunks = (b"x" * (1024 * 1024) for _ in range(6))  # no Content-Length
    refused = client.post("/api/v1/attachments", params={"name": "big"}, content=chunks)
    assert refused.json()["error"]["message"] == "the file is larger than 5 MB"
    assert client.get("/api/v1/attachments/missing").status_code == 404
    many = [upload(client, f"{i}")["id"] for i in range(11)]
    assert client.post(comments_url, json={"attachment_ids": many}).status_code == 422
    long = upload(client, "x" * 300 + ".pdf")["name"]
    assert len(long) == 200 and long.endswith(".pdf")

    anonymous = TestClient(client.app)
    assert anonymous.get(f"/api/v1/attachments/{many[0]}").status_code == 401
    assert anonymous.post("/api/v1/attachments?name=a", content=b"x").status_code in (401, 403)


def test_unused_files_go_after_a_day(
    client: TestClient, comments_url: str, session: Session
) -> None:
    settings = get_settings()
    folder = settings.attachments_path
    used, unused, recent = (upload(client, name) for name in ("used", "unused", "recent"))
    client.post(comments_url, json={"attachment_ids": [used["id"]]})
    before = utcnow() - timedelta(days=2)
    row = session.get(Attachment, unused["id"])
    assert row is not None
    row.updated_at = before
    session.commit()

    def age(path: Path) -> None:
        os.utime(path, (before.timestamp(), before.timestamp()))

    orphan, stranger = folder / ("Z" * 26), folder / "readme.txt"
    orphan.write_bytes(b"x")
    stranger.write_bytes(b"x")
    for path in (folder / used["id"], folder / unused["id"], orphan, stranger):
        age(path)
    worker.purge_trash(settings)
    left = {path.name for path in folder.iterdir()}
    assert left == {used["id"], recent["id"], "readme.txt"}

    # Files follow their project when it is deleted for good.
    (folder / used["id"]).unlink()
    assert client.get(f"/api/v1/attachments/{used['id']}").status_code == 404
