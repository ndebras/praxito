import json

from .conftest import McpClient


def test_run_save_and_delete_filters(mcp: McpClient) -> None:
    mcp.call("manage_project", action="create", name="Work")
    mcp.call(
        "add_tasks",
        tasks=[
            {"text": "Send the report today #Work p1"},
            {"text": "Call the bank tomorrow @phone"},
            {"text": "Read about Python"},
        ],
    )
    found = mcp.call("run_filter", query="today & #Work, @phone, search: pyth")
    assert found["summary"] == (
        "Task(s) found: 1 for 'today & #Work', 1 for '@phone', 1 for 'search: pyth'."
    )
    groups = found["data"]["groups"]
    assert [[t["content"] for t in g["tasks"]] for g in groups] == [
        ["Send the report"],
        ["Call the bank"],
        ["Read about Python"],
    ]
    paged = mcp.call("run_filter", query="all", limit=1)["data"]
    assert len(paged["groups"][0]["tasks"]) == 1 and paged["next_cursor"]

    refused = mcp.call("run_filter", query="today & (#Work")
    assert refused["error"]
    assert "missing ')' for the '(' opened here (at character 9)" in refused["summary"]
    assert mcp.call("run_filter")["error"]
    assert "unknown term 'urgent'" in mcp.call("run_filter", query="urgent")["summary"]

    saved = mcp.call("manage_filter", action="create", name="Calls", query="@phone", color="red")
    assert saved["summary"] == "Saved filter 'Calls'."
    assert mcp.call("manage_filter", action="create", name="Bad", query="@nobody")["error"]
    assert mcp.call("manage_filter", action="create", name="No query")["error"]
    assert mcp.call("manage_filter", action="update")["error"]
    updated = mcp.call("manage_filter", action="update", filter="calls", query="@phone | p1")
    assert updated["data"]["query"] == "@phone | p1"
    renamed = mcp.call("manage_filter", action="update", filter="Calls", name="Hot", favorite=True)
    assert renamed["data"]["favorite"] is True
    listed = mcp.call("find_filters")["data"]["filters"]
    assert [(f["name"], f["query"]) for f in listed] == [("Hot", "@phone | p1")]
    by_name = mcp.call("run_filter", saved="Hot")["data"]
    assert by_name["query"] == "@phone | p1"
    assert len(by_name["groups"][0]["tasks"]) == 2

    response = mcp.rpc("resources/read", {"uri": f"praxis://filter/{listed[0]['id']}"})
    resource = json.loads(response.json()["result"]["contents"][0]["text"])
    assert resource["filter"] == "Hot" and len(resource["groups"][0]["tasks"]) == 2

    gone = mcp.call("delete_object", type="filter", ref="Hot")
    assert gone["summary"] == "Deleted filter 'Hot'."
    assert mcp.call("find_filters")["data"]["filters"] == []


def test_find_tasks_uses_the_search_index(mcp: McpClient) -> None:
    mcp.call("add_tasks", tasks=[{"content": "Réserver le dentiste"}, {"content": "Dentelle"}])
    found = mcp.call("find_tasks", text="reserv dent")["data"]["tasks"]
    assert [t["content"] for t in found] == ["Réserver le dentiste"]
