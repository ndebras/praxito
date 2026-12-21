import pytest
from mcp.server.mcpserver.exceptions import ToolError

from praxis.mcp import journal

from .conftest import McpClient


def test_every_call_is_journaled_and_the_activity_names_the_client(mcp: McpClient) -> None:
    added = mcp.call("add_tasks", tasks=[{"content": "Buy milk"}])
    task_id = added["data"]["tasks"][0]["id"]
    assert mcp.call("update_tasks", tasks=[])["error"]  # refused before running: logged too
    mcp.call("update_tasks", changes=[{"id": task_id, "priority": 1}])
    assert mcp.call("run_filter", query="today & (")["error"]

    calls = mcp.http.get("/api/v1/mcp-calls").json()
    assert [(c["tool"], c["ok"], c["client"]) for c in calls] == [
        ("run_filter", False, "claude.ai"),
        ("update_tasks", True, "claude.ai"),
        ("update_tasks", False, "claude.ai"),
        ("add_tasks", True, "claude.ai"),
    ]
    assert "at character 10" in calls[0]["error"]
    assert '"content":"Buy milk"' in calls[3]["arguments"]
    older = mcp.http.get("/api/v1/mcp-calls", params={"before_id": calls[2]["id"]}).json()
    assert [c["tool"] for c in older] == ["add_tasks"]

    history = mcp.call("get_activity", task=task_id)
    assert history["summary"].startswith("2 change(s) in 7 day(s)")
    updated, created = history["data"]["events"]
    assert (created["action"], created["origin"], created["client"]) == (
        "created",
        "mcp",
        "claude.ai",
    )
    assert updated["before"] == {"priority": 4} and updated["after"] == {"priority": 1}
    assert updated["title"] == "Buy milk"
    assert mcp.call("get_activity", type="project", origin="web")["data"]["events"] == []

    events = mcp.http.get("/api/v1/activity", params={"object_type": "task"}).json()
    assert [(e["action"], e["title"], e["origin"]) for e in events] == [
        ("updated", "Buy milk", "mcp"),
        ("created", "Buy milk", "mcp"),
    ]
    refused = mcp.http.get("/api/v1/activity", params={"object_type": "thing"})
    assert refused.status_code == 422


def test_rate_limit(mcp: McpClient) -> None:
    journal.reset()
    for second in range(journal.RATE_LIMIT):
        journal.check_rate("U", now=100.0 + second * 0.1)
    with pytest.raises(ToolError, match="at most 120 a minute; try again in 49 s"):
        journal.check_rate("U", now=112.0)
    journal.check_rate("U", now=160.05)  # the first call has left the window
    journal.check_rate("other", now=112.0)
    journal.reset()


def test_long_arguments_are_cut(mcp: McpClient) -> None:
    mcp.call("add_tasks", tasks=[{"content": "x" * 990}, {"content": "y" * 990}, {"content": "z"}])
    [call] = mcp.http.get("/api/v1/mcp-calls").json()
    assert len(call["arguments"]) == journal.ARGUMENTS_MAX and call["arguments"].endswith("…")
