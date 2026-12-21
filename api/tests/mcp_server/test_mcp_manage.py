from typing import Any

from .conftest import McpClient


def test_manage_projects(mcp: McpClient) -> None:
    home = mcp.call("manage_project", action="create", name="Home", color="blue", favorite=True)
    assert home["summary"] == "Created project 'Home'."
    assert home["data"]["favorite"] is True
    garden = mcp.call("manage_project", action="create", name="Garden", parent="home")
    assert garden["data"]["parent_id"] == home["data"]["id"]
    renamed = mcp.call(
        "manage_project", action="update", project="Garden", name="Yard", description="Outside"
    )
    assert renamed["summary"] == "Updated project 'Yard'."
    top = mcp.call("manage_project", action="update", project="Yard", parent="")
    assert "parent_id" not in top["data"]
    archived = mcp.call("manage_project", action="archive", project="Home")
    assert archived["summary"] == "Archived project 'Home'."
    names = [p["name"] for p in mcp.call("find_projects")["data"]["projects"]]
    assert "Home" not in names
    restored = mcp.call("manage_project", action="unarchive", project="Home")
    assert restored["summary"] == "Restored project 'Home'."
    no_name = mcp.call("manage_project", action="create")
    assert no_name["error"] and "give the name" in no_name["summary"]
    no_target = mcp.call("manage_project", action="archive")
    assert no_target["error"] and "give the project to archive" in no_target["summary"]
    inbox = mcp.call("manage_project", action="archive", project="Inbox")
    assert inbox["error"] and "the Inbox cannot be archived" in inbox["summary"]


def test_manage_labels(mcp: McpClient) -> None:
    created = mcp.call("manage_label", action="create", name="waiting", color="red")
    assert created["summary"] == "Created label 'waiting'."
    updated = mcp.call(
        "manage_label", action="update", label="@waiting", name="blocked", favorite=True
    )
    assert updated["summary"] == "Updated label 'blocked'."
    assert updated["data"]["favorite"] is True
    assert mcp.call("manage_label", action="create")["error"]
    assert mcp.call("manage_label", action="update", name="x")["error"]
    spaces = mcp.call("manage_label", action="create", name="two words")
    assert spaces["error"] and "field name" in spaces["summary"]
    missing = mcp.call("manage_label", action="update", label="nope", name="x")
    assert missing["error"] and "label 'nope' not found" in missing["summary"]


def test_delete_tasks(mcp: McpClient) -> None:
    created = mcp.call("add_tasks", tasks=[{"content": "Old"}, {"content": "Keep"}])
    old: dict[str, Any] = created["data"]["tasks"][0]
    result = mcp.call("delete_tasks", ids=[old["id"]])
    assert result["summary"] == "Moved 1 task(s) to the trash."
    assert result["data"] == {"deleted": ["Old"]}
    assert [t["content"] for t in mcp.call("find_tasks")["data"]["tasks"]] == ["Keep"]
    again = mcp.call("delete_tasks", ids=[old["id"]])
    assert again["error"] and "not found" in again["summary"]


def test_delete_object(mcp: McpClient) -> None:
    mcp.call("manage_project", action="create", name="Temp")
    mcp.call("add_tasks", tasks=[{"content": "In temp", "project": "Temp", "labels": ["x"]}])
    gone = mcp.call("delete_object", type="project", ref="temp")
    assert gone["summary"] == "Deleted project 'Temp'."
    assert mcp.call("find_tasks")["data"]["tasks"] == []
    label = mcp.call("delete_object", type="label", ref="x")
    assert label["summary"] == "Deleted label 'x'."
    assert mcp.call("find_labels")["data"]["labels"] == []
    inbox = mcp.call("delete_object", type="project", ref="Inbox")
    assert inbox["error"]


def test_deletion_needs_its_scope(app_client: Any) -> None:
    writer = McpClient(app_client).connect(scopes=["tasks:read", "tasks:write"])
    task = writer.call("add_tasks", tasks=[{"content": "x"}])["data"]["tasks"][0]
    refused = writer.call("delete_tasks", ids=[task["id"]])
    assert refused["error"] and "tasks:delete" in refused["summary"]
    tools = {tool["name"]: tool for tool in writer.rpc("tools/list").json()["result"]["tools"]}
    assert tools["delete_tasks"]["annotations"]["destructiveHint"] is True
    assert tools["delete_object"]["annotations"]["destructiveHint"] is True
    assert tools["manage_project"]["annotations"]["destructiveHint"] is False
