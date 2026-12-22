import base64
import time

import pytest

from praxis.mcp import files

from .conftest import McpClient


def _task(mcp: McpClient) -> str:
    [task] = mcp.call("add_tasks", tasks=[{"text": "Paint"}])["data"]["tasks"]
    return str(task["ref"])


def _files(mcp: McpClient, task: str) -> list[tuple[str, str, int]]:
    shown = mcp.call("get_task", task_id=task)["data"].get("comments", [])
    return [(f["name"], f["type"], f["size"]) for c in shown for f in c["files"]]


def test_attaches_a_small_file(mcp: McpClient) -> None:
    task = _task(mcp)
    encoded = base64.b64encode(b"\x89PNG").decode()
    added = mcp.call(
        "add_attachment", name="wall.png", task_id=task, content_base64=encoded, comment="Before"
    )
    assert added["summary"] == "File 'wall.png' attached to 'Paint'."
    assert added["data"]["text"] == "Before"
    mcp.call("add_attachment", name="colours.md", task_id=task, text="# Bleu é")
    assert _files(mcp, task) == [("wall.png", "image/png", 4), ("colours.md", "text/markdown", 9)]

    mcp.call("manage_project", action="create", name="Home")
    mcp.call("add_attachment", name="a.txt", project="Home", text="a")
    [comment] = mcp.call("find_comments", project="Home")["data"]["comments"]
    assert comment["files"][0]["name"] == "a.txt"

    [call] = [
        c
        for c in mcp.http.get("/api/v1/mcp-calls").json()
        if c["tool"] == "add_attachment" and "wall.png" in c["arguments"]
    ]
    assert encoded not in call["arguments"] and "<8 characters>" in call["arguments"]


def test_refuses_a_wrong_file(mcp: McpClient) -> None:
    task = _task(mcp)
    both = mcp.call("add_attachment", name="a", task_id=task, text="a", content_base64="YQ==")
    assert "not both" in both["summary"]
    bad = mcp.call("add_attachment", name="a", task_id=task, content_base64="not base64!")
    assert "not valid base64" in bad["summary"]
    assert "empty" in mcp.call("add_attachment", name="a", task_id=task, text="")["summary"]
    assert mcp.call("add_attachment", name="a", task_id="T-999", text="a")["error"]
    assert mcp.call("add_attachment", name="a", text="a")["error"]
    assert _files(mcp, task) == []


def test_upload_link_works_once(mcp: McpClient) -> None:
    task = _task(mcp)
    given = mcp.call("add_attachment", name="quote.pdf", task_id=task, comment="The quote")
    assert given["summary"].startswith("Nothing attached yet")
    url = given["data"]["upload_url"]
    mcp.http.cookies.clear()  # the link is enough
    assert _files(mcp, task) == []

    assert mcp.http.put(url, content=b"x" * (5 * 1024 * 1024 + 1)).status_code == 422
    sent = mcp.http.put(url, content=b"%PDF")
    assert sent.status_code == 201, sent.text
    assert sent.json()["attached"] == "quote.pdf"
    assert _files(mcp, task) == [("quote.pdf", "application/pdf", 4)]
    assert mcp.http.put(url, content=b"again").status_code == 409
    assert mcp.http.put(url[:-1] + "!", content=b"x").status_code == 403
    [event] = mcp.call("get_activity", type="comment")["data"]["events"]
    assert (event["origin"], event["client"]) == ("mcp", "claude.ai")


def test_upload_link_expires(mcp: McpClient, monkeypatch: pytest.MonkeyPatch) -> None:
    url = mcp.call("add_attachment", name="a.txt", task_id=_task(mcp))["data"]["upload_url"]
    later = time.time() + files.LINK_MINUTES * 60 + 5
    monkeypatch.setattr("itsdangerous.timed.time.time", lambda: later)
    assert mcp.http.put(url, content=b"x").status_code == 403


def test_no_upload_link_over_stdio(mcp: McpClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(files, "_links", None)
    refused = mcp.call("add_attachment", name="a.txt", task_id=_task(mcp))
    assert refused["error"] and "no content" in refused["summary"]
