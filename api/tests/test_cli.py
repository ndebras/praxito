"""The `praxito` command (cli/praxito.py), against a real server on a local port."""

import importlib.util
import io
import json
import socket
import threading
import time
from collections.abc import Callable, Iterator
from datetime import timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from typing import Any

import httpx
import pytest
import uvicorn

from praxis.db import utcnow
from praxis.main import create_app

SCRIPT = Path(__file__).resolve().parents[2] / "cli" / "praxito.py"
spec = importlib.util.spec_from_file_location("praxito_cli", SCRIPT)
assert spec is not None and spec.loader is not None
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)

Run = Callable[..., tuple[int, str, str]]


@pytest.fixture
def server(database_url: str, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    listener = socket.create_server(("127.0.0.1", 0))
    app = uvicorn.Server(uvicorn.Config(create_app(), log_level="warning"))
    thread = threading.Thread(target=app.run, args=([listener],), daemon=True)
    thread.start()
    while not app.started:
        time.sleep(0.01)
    yield f"http://127.0.0.1:{listener.getsockname()[1]}"
    app.should_exit = True
    thread.join(timeout=10)


@pytest.fixture
def web(server: str) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=server) as client:
        client.headers["X-CSRF-Token"] = client.post("/auth/test-login").json()["csrf_token"]
        yield client


@pytest.fixture
def run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]) -> Run:
    monkeypatch.setenv("XDG_CONFIG_HOME", str(tmp_path))
    monkeypatch.delenv("PRAXITO_URL", raising=False)
    monkeypatch.delenv("PRAXITO_TOKEN", raising=False)

    def call(*argv: str, stdin: str = "") -> tuple[int, str, str]:
        monkeypatch.setattr("sys.stdin", io.StringIO(stdin))
        status = cli.main(list(argv))
        out, err = capsys.readouterr()
        return status, out, err

    return call


def token(web: httpx.Client, **fields: Any) -> str:
    created = web.post("/api/v1/tokens", json={"name": "Laptop", **fields})
    return str(created.json()["token"])


@pytest.fixture
def signed_in(run: Run, web: httpx.Client, server: str) -> Run:
    status, out, _err = run("login", server, stdin=token(web) + "\n")
    assert (status, out) == (0, f"Connected to {server}.\n")
    return run


def test_login_keeps_the_token_private(signed_in: Run, tmp_path: Path) -> None:
    kept = tmp_path / "praxito" / "cli.json"
    assert kept.stat().st_mode & 0o777 == 0o600
    assert signed_in("logout")[0] == 0
    assert not kept.exists()
    status, _out, err = signed_in("today")
    assert status == 1 and "run praxito login" in err


def test_add_list_today_done(signed_in: Run, web: httpx.Client) -> None:
    web.post("/api/v1/projects", json={"name": "Work"})
    status, out, _err = signed_in("add", "Call", "Bob today #Work p1 @phone")
    assert (status, out) == (0, "Added T-1    p1 Call Bob [today] #Work @phone\n")
    late = (utcnow() - timedelta(days=400)).date()
    web.post("/api/v1/tasks", json={"content": "Old", "due_date": late.isoformat()})
    web.post("/api/v1/tasks", json={"content": "Step", "parent_id": "T-1"})
    web.post("/api/v1/tasks", json={"content": "[Doc](https://example.com)\x1b[31m"})

    out = signed_in("today")[1]
    assert out == (
        f"Overdue\nT-2    p4 Old [{late:%d/%m/%Y}] #Inbox\n\n"
        "Today\nT-1    p1 Call Bob [today] #Work @phone\n  T-3    p4 Step #Work\n"
    )
    assert signed_in("list", "work")[1] == ("T-1    p1 Call Bob [today] @phone\n  T-3    p4 Step\n")
    everything = signed_in("list")[1]
    assert everything.count("\n") == 4 and "Doc [31m #Inbox" in everything
    assert "example.com" not in everything and "\x1b" not in everything

    assert signed_in("done", "1", "T-2")[1] == "Done T-1 Call Bob\nDone T-2 Old\n"
    assert signed_in("list", "Work")[1] == "No task.\n"
    logged = web.get("/api/v1/activity", params={"origin": "cli"}).json()
    assert {e["client"] for e in logged} == {"Laptop"}


def test_recurring_task_goes_to_its_next_date(signed_in: Run) -> None:
    signed_in("add", "Water the plants every day")
    assert signed_in("done", "T-1")[1] == "Done T-1 Water the plants, next on tomorrow\n"


def test_filter(signed_in: Run, web: httpx.Client) -> None:
    signed_in("add", "One p1")
    signed_in("add", "Two p2")
    web.post("/api/v1/filters", json={"name": "Hot", "query": "p1"})
    assert signed_in("filter", "p2")[1] == "T-2    p2 Two #Inbox\n"
    assert signed_in("filter", "hot")[1] == "T-1    p1 One #Inbox\n"
    assert signed_in("filter", "p1,", "p2")[1] == (
        "p1\nT-1    p1 One #Inbox\n\np2\nT-2    p2 Two #Inbox\n"
    )
    status, _out, err = signed_in("filter", "today & (p1")
    assert status == 1 and err.startswith("praxito: missing ')'")


def test_json(signed_in: Run) -> None:
    assert json.loads(signed_in("add", "--json", "Été")[1])["content"] == "Été"
    assert [t["ref"] for t in json.loads(signed_in("list", "--json")[1])] == ["T-1"]
    assert set(json.loads(signed_in("today", "--json")[1])) == {"day", "overdue", "today"}
    assert json.loads(signed_in("filter", "--json", "all")[1])[0]["query"] == "all"
    status, out, err = signed_in("done", "--json", "T-1", "T-99")
    assert status == 1 and "T-99 not found" in err
    assert [t["is_completed"] for t in json.loads(out)] == [True]


def test_refusals(
    run: Run, web: httpx.Client, server: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert "https://" in run("login", "http://tasks.example.com")[2]
    assert "not a server address" in run("login", "ftp://tasks.example.com")[2]
    assert "not a token" in run("login", server, stdin="\n")[2]
    assert "token is not accepted" in run("login", server, stdin="praxis_wrong")[2]
    monkeypatch.setenv("PRAXITO_URL", server)
    monkeypatch.setenv("PRAXITO_TOKEN", token(web, can_write=False))
    assert run("list")[1] == "No task.\n"
    assert run("add", "Nothing")[2] == "praxito: this API token is read-only\n"
    assert "no project is named 'Nowhere'" in run("list", "Nowhere")[2]
    monkeypatch.setenv("PRAXITO_URL", "http://127.0.0.1:1")
    assert "cannot reach" in run("list")[2]


def test_the_kept_token_goes_to_its_own_server_only(
    signed_in: Run, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PRAXITO_URL", "http://127.0.0.1:1")
    assert "not connected" in signed_in("list")[2]


@pytest.mark.parametrize(("status", "message"), [(302, "status 302"), (200, "as a Praxito")])
def test_another_server(
    run: Run, monkeypatch: pytest.MonkeyPatch, status: int, message: str
) -> None:
    """A redirect is not followed, and a page that is not the API is told."""
    asked: list[str] = []

    class Other(BaseHTTPRequestHandler):
        def do_GET(self) -> None:
            asked.append(self.path)
            self.send_response(status)
            self.send_header("Location", "/elsewhere")
            self.end_headers()
            self.wfile.write(b"<html>")

        def log_message(self, *_args: Any) -> None:
            pass

    other = HTTPServer(("127.0.0.1", 0), Other)
    threading.Thread(target=other.serve_forever, daemon=True).start()
    monkeypatch.setenv("PRAXITO_URL", f"http://127.0.0.1:{other.server_port}")
    monkeypatch.setenv("PRAXITO_TOKEN", "praxis_x")
    assert message in run("list")[2]
    assert asked == ["/api/v1/projects"]
    other.shutdown()
