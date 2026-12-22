from fastapi.testclient import TestClient

from .conftest import McpClient


def test_instantiate_a_template(mcp: McpClient, client: TestClient) -> None:
    mcp.call("manage_project", action="create", name="Onboarding")
    mcp.call(
        "add_tasks",
        tasks=[{"text": "Badge 07/01/2030 #Onboarding"}, {"text": "Laptop 09/01/2030 #Onboarding"}],
    )
    project = mcp.call("find_projects")["data"]["projects"]
    wanted = next(p["id"] for p in project if p["name"] == "Onboarding")
    client.post("/api/v1/templates", json={"project_id": wanted}).raise_for_status()

    listed = mcp.call("find_templates")["data"]["templates"]
    assert [(t["name"], t["tasks"], t["dated"]) for t in listed] == [("Onboarding", 2, True)]

    arguments = {
        "template": "onboarding",
        "name": "Alex",
        "start": "04/03/2030",
        "idempotency_key": "k",
    }
    made = mcp.call("instantiate_template", **arguments)
    assert made["summary"] == "Created project 'Alex' from the template 'Onboarding'."
    assert mcp.call("instantiate_template", **arguments)["data"] == made["data"]
    found = mcp.call("find_tasks", project="Alex")["data"]["tasks"]
    assert [(t["content"], t["due"]) for t in found] == [
        ("Badge", "2030-03-04"),
        ("Laptop", "2030-03-06"),
    ]

    assert mcp.call("instantiate_template", template="Nothing")["error"]
    assert mcp.call("instantiate_template", template="Onboarding", start="soonish")["error"]
