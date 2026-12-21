"""Performance benchmark: fills a throw-away database, then times the main routes.

    cd api && uv run python scripts/benchmark.py --tasks 5000

It never touches a real database: it creates its own SQLite file in a temporary
directory. Prints a Markdown table of median times (see docs/performance.md).
"""

import argparse
import asyncio
import os
import random
import statistics
import sys
import tempfile
import time
from collections.abc import Callable
from datetime import date, timedelta
from datetime import time as clock
from pathlib import Path
from typing import Any

API_DIR = Path(__file__).resolve().parent.parent
WORDS = [
    "pay", "call", "buy", "write", "review", "plan", "fix", "send",
    "book", "clean", "read", "email", "order", "check", "update",
]  # fmt: skip


def seed(count: int) -> str:
    """Creates the user and `count` tasks; returns the user id."""
    from praxis.db import get_session_factory
    from praxis.domain import labels, projects, sections, tasks
    from praxis.domain.actor import Actor
    from praxis.domain.users import ensure_user
    from praxis.settings import get_settings

    random.seed(1)
    session = get_session_factory()()
    github_id = get_settings().allowed_github_ids[0]
    user = ensure_user(session, github_id=github_id, github_login="bench")
    actor = Actor(user_id=user.id, origin="web")
    found = [projects.create_project(session, actor, f"Project {i}") for i in range(20)]
    parts = [
        sections.create_section(session, actor, p.id, f"S{j}") for p in found for j in range(3)
    ]
    tags = [labels.create_label(session, actor, f"l{i}") for i in range(10)]
    today = date.today()
    created: list[Any] = []
    for i in range(count):
        fields: dict[str, Any] = {"priority": random.randint(1, 4)}
        draw = random.random()
        if draw < 0.4:
            fields["section_id"] = random.choice(parts).id
        elif draw < 0.8:
            fields["project_id"] = random.choice(found).id
        if random.random() < 0.5:
            fields["due_date"] = today + timedelta(days=random.randint(-20, 40))
            if random.random() < 0.3:
                fields["due_time"] = clock(random.randint(7, 20), 0)
        if random.random() < 0.3:
            fields["labels"] = [random.choice(tags).name]
        if created and random.random() < 0.15:
            fields = {"parent_id": random.choice(created).id}
        title = " ".join(random.sample(WORDS, 3)) + f" {i}"
        created.append(tasks.create_task(session, actor, title, description="Notes " * 3, **fields))
        if i % 500 == 0:
            session.commit()
    for task in random.sample(created, count // 5):
        if not task.is_completed:
            tasks.complete_task(session, actor, task.id)
    session.commit()
    return user.id


def median_ms(call: Callable[[], object], runs: int) -> float:
    call()  # warm-up
    times = []
    for _ in range(runs):
        start = time.perf_counter()
        call()
        times.append((time.perf_counter() - start) * 1000)
    return statistics.median(times)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--tasks", type=int, default=5000)
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()

    folder = tempfile.mkdtemp(prefix="praxis-bench-")
    os.environ["PRAXIS_DATABASE_URL"] = f"sqlite:///{folder}/bench.db"
    os.environ["PRAXIS_ENVIRONMENT"] = "test"
    os.chdir(API_DIR)

    from alembic import command
    from alembic.config import Config
    from fastapi.testclient import TestClient

    from praxis.domain.actor import Actor
    from praxis.main import create_app
    from praxis.mcp import common
    from praxis.mcp.server import build_server
    from praxis.settings import get_settings

    command.upgrade(Config("alembic.ini"), "head")
    started = time.perf_counter()
    user_id = seed(args.tasks)
    print(f"{args.tasks} tasks created in {time.perf_counter() - started:.1f} s\n")

    client = TestClient(create_app())
    client.headers["X-CSRF-Token"] = client.post("/auth/test-login").json()["csrf_token"]
    project = client.get("/api/v1/projects").json()[1]["id"]

    def get(url: str, **params: Any) -> Callable[[], object]:
        def call() -> object:
            response = client.get(url, params=params)
            response.raise_for_status()
            return response

        return call

    def post(url: str, body: dict[str, Any]) -> Callable[[], object]:
        def call() -> object:
            response = client.post(url, json=body)
            response.raise_for_status()
            return response

        return call

    common.use_local_actor(Actor(user_id=user_id, origin="mcp", client="benchmark"))
    server = build_server(get_settings(), None)

    def tool(name: str, **arguments: Any) -> Callable[[], object]:
        return lambda: asyncio.run(server.call_tool(name, arguments))

    # Over HTTP as claude.ai calls it: OAuth token check, JSON-RPC, journal.
    sys.path.insert(0, str(API_DIR / "tests" / "mcp_server"))
    from conftest import BASE, McpClient  # type: ignore[import-not-found]

    http = TestClient(create_app(), base_url=BASE)
    http.__enter__()
    mcp = McpClient(http).connect()

    def remote(name: str, **arguments: Any) -> Callable[[], object]:
        def call() -> object:
            response = mcp.rpc("tools/call", {"name": name, "arguments": arguments})
            response.raise_for_status()
            if response.json()["result"]["isError"]:
                raise RuntimeError(response.text)
            return response

        return call

    cases: list[tuple[str, Callable[[], object]]] = [
        ("GET /views/today", get("/api/v1/views/today")),
        ("GET /views/upcoming (14 days)", get("/api/v1/views/upcoming")),
        ("GET /views/inbox", get("/api/v1/views/inbox")),
        ("GET /projects/{id}/tasks", get(f"/api/v1/projects/{project}/tasks")),
        (
            "GET /views/filter `today | overdue`",
            get("/api/v1/views/filter", query="today | overdue"),
        ),
        (
            "GET /views/filter `##Project 1 & p1, @l3`",
            get("/api/v1/views/filter", query="##Project 1 & p1, @l3"),
        ),
        ("GET /views/filter `all`", get("/api/v1/views/filter", query="all")),
        ("GET /search?q=pay", get("/api/v1/search", q="pay")),
        ("GET /activity (100 events)", get("/api/v1/activity")),
        ("GET /views/completed (7 days)", get("/api/v1/views/completed")),
        ("GET /sync (full)", get("/api/v1/sync")),
        ("GET /export?format=csv", get("/api/v1/export", format="csv")),
        ("POST /tasks", post("/api/v1/tasks", {"content": "Benchmark"})),
        ("POST /quick-add", post("/api/v1/quick-add", {"text": "call Bob tomorrow 3pm p1"})),
        ("MCP get_overview", tool("get_overview")),
        ("MCP find_tasks due=upcoming", tool("find_tasks", due="upcoming")),
        ("MCP find_tasks text=pay", tool("find_tasks", text="pay")),
        ("MCP run_filter `overdue & p1`", tool("run_filter", query="overdue & p1")),
        ("MCP over HTTP: tools/list", lambda: mcp.rpc("tools/list").raise_for_status()),
        ("MCP over HTTP: get_overview", remote("get_overview")),
        ("MCP over HTTP: find_tasks due=upcoming", remote("find_tasks", due="upcoming")),
        ("MCP over HTTP: run_filter `overdue & p1`", remote("run_filter", query="overdue & p1")),
        ("MCP over HTTP: add_tasks (1 task)", remote("add_tasks", tasks=[{"text": "x p3"}])),
        (
            "MCP over HTTP: add_tasks (50 tasks)",
            remote("add_tasks", tasks=[{"text": f"t{i} tomorrow"} for i in range(50)]),
        ),
    ]
    print("| Case | Median (ms) |\n| --- | ---: |")
    for label, call in cases:
        print(f"| {label} | {median_ms(call, args.runs):.0f} |")


if __name__ == "__main__":
    main()
