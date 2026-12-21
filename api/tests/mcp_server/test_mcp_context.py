import asyncio
import json
from collections.abc import Iterator
from typing import Any

import pytest
from sqlalchemy.orm import Session

from praxis.domain.users import ensure_user
from praxis.mcp import common, stdio
from praxis.mcp.server import build_server
from praxis.settings import get_settings

from .conftest import McpClient


def read(mcp: McpClient, uri: str) -> Any:
    response = mcp.rpc("resources/read", {"uri": uri})
    assert response.status_code == 200, response.text
    return json.loads(response.json()["result"]["contents"][0]["text"])


def test_resources(mcp: McpClient) -> None:
    listed = mcp.rpc("resources/list").json()["result"]["resources"]
    assert {r["uri"] for r in listed} == {"praxis://today", "praxis://upcoming"}
    templates = mcp.rpc("resources/templates/list").json()["result"]["resourceTemplates"]
    assert [t["uriTemplate"] for t in templates] == [
        "praxis://project/{id}",
        "praxis://filter/{id}",
    ]
    mcp.call("manage_project", action="create", name="Home")
    mcp.call(
        "add_tasks",
        tasks=[
            {"content": "Now", "due": "today"},
            {"content": "Soon", "due": "in 3 days", "project": "Home"},
            {"content": "Later", "due": "in 30 days", "project": "Home"},
        ],
    )
    assert [t["content"] for t in read(mcp, "praxis://today")["tasks"]] == ["Now"]
    assert [t["content"] for t in read(mcp, "praxis://upcoming")["tasks"]] == ["Now", "Soon"]
    home = mcp.call("find_projects", text="Home")["data"]["projects"][0]["id"]
    project = read(mcp, f"praxis://project/{home}")
    assert project["project"] == "Home"
    assert [t["content"] for t in project["tasks"]] == ["Soon", "Later"]


def test_prompts(mcp: McpClient) -> None:
    prompts = mcp.rpc("prompts/list").json()["result"]["prompts"]
    titles = {p["name"]: p["title"] for p in prompts}
    assert titles == {
        "plan_my_day": "Plan my day",
        "weekly_review": "Weekly review",
        "triage_inbox": "Triage the Inbox",
    }
    for name in titles:
        result = mcp.rpc("prompts/get", {"name": name}).json()["result"]
        assert "Praxito" in result["messages"][0]["content"]["text"]


@pytest.fixture
def local(session: Session) -> Iterator[None]:
    yield
    common.use_local_actor(None)


def test_stdio_acts_as_the_local_user(database_url: str, session: Session, local: None) -> None:
    assert stdio.local_actor() is None
    ensure_user(session, github_id=get_settings().allowed_github_ids[0], github_login="me")
    session.commit()
    actor = stdio.local_actor()
    assert actor is not None and actor.client == "stdio"
    common.use_local_actor(actor)
    server = build_server(get_settings(), None)
    result = asyncio.run(server.call_tool("add_tasks", {"tasks": [{"content": "From stdio"}]}))
    assert "Created 1 task(s)." in str(result)
    found = asyncio.run(server.call_tool("find_tasks", {}))
    assert "From stdio" in str(found)
