from .conftest import McpClient


def test_comments(mcp: McpClient) -> None:
    [task] = mcp.call("add_tasks", tasks=[{"text": "Paint"}])["data"]["tasks"]
    mcp.call("manage_project", action="create", name="Home")
    added = mcp.call("add_comment", text="Blue, not green", task_id=task["id"])
    assert added["summary"] == "Comment added to 'Paint'."
    mcp.call("add_comment", text="Budget: 500", project="Home")

    shown = mcp.call("get_task", task_id=task["id"])["data"]["comments"]
    assert [c["text"] for c in shown] == ["Blue, not green"]
    listed = mcp.call("find_comments", project="Home")
    assert [c["text"] for c in listed["data"]["comments"]] == ["Budget: 500"]
    assert mcp.call("find_comments")["error"]
    assert mcp.call("add_comment", text="x", task_id=task["id"], project="Home")["error"]

    gone = mcp.call("delete_object", type="comment", ref=added["data"]["id"])
    assert gone["error"] is False
    assert "comments" not in mcp.call("get_task", task_id=task["id"])["data"]
