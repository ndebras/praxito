from .conftest import McpClient


def test_manage_and_use_sections(mcp: McpClient) -> None:
    mcp.call("manage_project", action="create", name="Home")
    kitchen = mcp.call("manage_section", action="create", project="Home", name="Kitchen")
    assert kitchen["summary"] == "Created section 'Kitchen'."
    mcp.call("manage_section", action="create", project="Home", name="Garden", description="Out")
    moved = mcp.call("manage_section", action="move", section="Garden", project="Home", position=0)
    assert moved["summary"] == "Moved section 'Garden'."
    listed = mcp.call("find_sections", project="Home")["data"]["sections"]
    assert [(s["name"], s["project"]) for s in listed] == [("Garden", "Home"), ("Kitchen", "Home")]
    renamed = mcp.call("manage_section", action="update", section="Garden", name="Yard")
    assert renamed["data"]["name"] == "Yard"

    added = mcp.call(
        "add_tasks",
        tasks=[
            {"content": "Cook", "project": "Home", "section": "Kitchen"},
            {"text": "Mow #Home /Yard p3"},
            {"text": "Weed", "section": kitchen["data"]["id"]},
        ],
    )["data"]["tasks"]
    assert [(t["section"], t["project"]) for t in added] == [("Kitchen", "Home")] * 1 + [
        ("Yard", "Home"),
        ("Kitchen", "Home"),
    ]
    found = mcp.call("find_tasks", project="Home", section="Kitchen")["data"]["tasks"]
    assert [t["content"] for t in found] == ["Cook", "Weed"]

    out = mcp.call("move_tasks", ids=[added[0]["id"]], section="")["data"]["tasks"][0]
    assert "section" not in out
    back = mcp.call("move_tasks", ids=[added[0]["id"]], section="Yard", project="Home")
    assert back["data"]["tasks"][0]["section"] == "Yard"

    archived = mcp.call("manage_section", action="archive", section="Yard")
    assert archived["summary"] == "Archived section 'Yard'."
    assert len(mcp.call("find_sections")["data"]["sections"]) == 1
    hidden = mcp.call("find_sections", include_archived=True)["data"]["sections"]
    assert any(s.get("archived") for s in hidden)
    assert mcp.call("manage_section", action="unarchive", section="Yard")["error"] is False

    assert mcp.call("manage_section", action="create", name="x")["error"]
    assert mcp.call("manage_section", action="update")["error"]
    assert mcp.call("manage_section", action="move", section="Yard")["error"]

    gone = mcp.call("delete_object", type="section", ref="Yard")
    assert gone["summary"] == "Deleted section 'Yard'; 2 task(s) moved to the trash."
