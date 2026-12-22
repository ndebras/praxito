from datetime import date, timedelta
from typing import Any

import pytest
from sqlalchemy import update
from sqlalchemy.orm import Session

from praxis.models import Task

from .conftest import McpClient


def rest(mcp: McpClient, url: str, **body: Any) -> dict[str, Any]:
    response = mcp.http.post(url, json=body, headers={"X-CSRF-Token": mcp.csrf})
    assert response.status_code in (200, 201), response.text
    result: dict[str, Any] = response.json()
    return result


@pytest.fixture
def data(mcp: McpClient) -> dict[str, Any]:
    today = date.fromisoformat(mcp.call("get_overview")["data"]["today"])
    home = rest(mcp, "/api/v1/projects", name="Maison")
    work = rest(mcp, "/api/v1/projects", name="Work")
    garden = rest(mcp, "/api/v1/projects", name="Garden", parent_id=home["id"])
    rest(mcp, "/api/v1/labels", name="calls")
    bill = rest(
        mcp,
        "/api/v1/tasks",
        content="Pay the electricity bill",
        project_id=home["id"],
        priority=2,
        due_date=(today - timedelta(days=2)).isoformat(),
        labels=["admin"],
    )
    call = rest(
        mcp,
        "/api/v1/tasks",
        content="Call the plumber",
        description="About the boiler",
        project_id=home["id"],
        due_date=today.isoformat(),
        due_time="15:00",
        labels=["calls"],
    )
    sub = rest(mcp, "/api/v1/tasks", content="Find the number", parent_id=call["id"])
    report = rest(
        mcp,
        "/api/v1/tasks",
        content="Write the report",
        project_id=work["id"],
        due_date=(today + timedelta(days=3)).isoformat(),
    )
    idea = rest(mcp, "/api/v1/tasks", content="Some idea")
    done = rest(mcp, "/api/v1/tasks", content="Old chore", project_id=work["id"])
    rest(mcp, f"/api/v1/tasks/{done['id']}/complete")
    return {
        "home": home,
        "work": work,
        "garden": garden,
        "bill": bill,
        "call": call,
        "sub": sub,
        "report": report,
        "idea": idea,
        "done": done,
        "today": today,
    }


def titles(result: dict[str, Any]) -> list[str]:
    return [task["content"] for task in result["data"]["tasks"]]


def test_tools_are_listed_read_only(mcp: McpClient) -> None:
    tools = mcp.rpc("tools/list").json()["result"]["tools"]
    names = {tool["name"] for tool in tools}
    assert {"find_tasks", "get_task", "find_projects", "find_labels"} <= names
    assert {"parse_quick_add", "get_completed", "get_overview"} <= names
    read = {"find_tasks", "get_task", "find_projects", "find_labels", "parse_quick_add"}
    read |= {"get_completed", "get_overview", "get_productivity"}
    assert all(tool["annotations"]["readOnlyHint"] for tool in tools if tool["name"] in read)
    find = next(tool for tool in tools if tool["name"] == "find_tasks")
    assert "ctx" not in find["inputSchema"]["properties"]
    assert find["inputSchema"]["properties"]["due"]["anyOf"][0]["enum"] == [
        "today",
        "overdue",
        "upcoming",
        "no_date",
    ]


def test_find_tasks_criteria(mcp: McpClient, data: dict[str, Any]) -> None:
    every = mcp.call("find_tasks")
    assert titles(every) == [
        "Pay the electricity bill",
        "Call the plumber",
        "Write the report",
        "Find the number",
        "Some idea",
    ]
    assert every["summary"].startswith("5 task(s) found")
    assert titles(mcp.call("find_tasks", text="boiler")) == ["Call the plumber"]
    assert titles(mcp.call("find_tasks", project="maison")) == [
        "Pay the electricity bill",
        "Call the plumber",
        "Find the number",
    ]
    assert titles(mcp.call("find_tasks", project=data["work"]["id"])) == ["Write the report"]
    assert titles(mcp.call("find_tasks", label="Calls")) == ["Call the plumber"]
    assert titles(mcp.call("find_tasks", priority=2)) == ["Pay the electricity bill"]
    assert titles(mcp.call("find_tasks", due="today")) == [
        "Pay the electricity bill",
        "Call the plumber",
    ]
    assert titles(mcp.call("find_tasks", due="overdue")) == ["Pay the electricity bill"]
    assert titles(mcp.call("find_tasks", due="upcoming")) == [
        "Call the plumber",
        "Write the report",
    ]
    assert titles(mcp.call("find_tasks", due="no_date")) == ["Find the number", "Some idea"]
    later = (data["today"] + timedelta(days=1)).isoformat()
    assert titles(mcp.call("find_tasks", due_from=later)) == ["Write the report"]
    call = mcp.call("find_tasks", text="plumber")["data"]["tasks"][0]
    assert call["due"] == f"{data['today'].isoformat()} 15:00"
    assert call["labels"] == ["calls"] and call["project"] == "Maison"


def test_find_tasks_pages(mcp: McpClient, data: dict[str, Any]) -> None:
    first = mcp.call("find_tasks", limit=2)
    assert len(first["data"]["tasks"]) == 2 and "next_cursor" in first["summary"]
    second = mcp.call("find_tasks", limit=2, cursor=first["data"]["next_cursor"])
    third = mcp.call("find_tasks", limit=2, cursor=second["data"]["next_cursor"])
    assert titles(first) + titles(second) + titles(third) == titles(mcp.call("find_tasks"))
    assert third["data"]["next_cursor"] is None
    bad = mcp.call("find_tasks", cursor="!!!")
    assert bad["error"] and "invalid cursor" in bad["summary"]


def test_errors_name_the_field(mcp: McpClient, data: dict[str, Any]) -> None:
    missing = mcp.call("find_tasks", project="Nowhere")
    assert missing["error"]
    assert missing["summary"].endswith(
        "project 'Nowhere' not found (field project, expected a project id or exact name)"
    )
    unknown = mcp.call("get_task", task_id="nope")
    assert unknown["error"] and unknown["summary"].endswith("task nope not found (field task_id)")
    invalid = mcp.call("find_tasks", priority=9)
    assert invalid["error"]


def test_get_task_with_subtasks(mcp: McpClient, data: dict[str, Any]) -> None:
    result = mcp.call("get_task", task_id=data["call"]["id"])
    task = result["data"]
    assert task["description"] == "About the boiler"
    assert [child["content"] for child in task["subtasks"]] == ["Find the number"]
    assert task["subtasks"][0]["parent_id"] == data["call"]["id"]
    assert result["summary"] == "Task 'Call the plumber', 1 sub-task(s)."


def test_projects_and_labels(mcp: McpClient, data: dict[str, Any]) -> None:
    found = mcp.call("find_projects")["data"]["projects"]
    assert sorted(p["name"] for p in found) == ["Garden", "Inbox", "Maison", "Work"]
    garden = next(p for p in found if p["name"] == "Garden")
    assert garden["parent_id"] == data["home"]["id"]
    assert [p["name"] for p in mcp.call("find_projects", text="ar")["data"]["projects"]] == [
        "Garden"
    ]
    rest(mcp, f"/api/v1/projects/{data['work']['id']}/archive")
    assert "Work" not in [p["name"] for p in mcp.call("find_projects")["data"]["projects"]]
    archived = mcp.call("find_projects", include_archived=True)["data"]["projects"]
    assert next(p for p in archived if p["name"] == "Work")["archived"] is True
    labels = mcp.call("find_labels")["data"]["labels"]
    assert sorted(label["name"] for label in labels) == ["admin", "calls"]
    assert [label["name"] for label in mcp.call("find_labels", text="CAL")["data"]["labels"]] == [
        "calls"
    ]


def test_parse_quick_add(mcp: McpClient, data: dict[str, Any]) -> None:
    result = mcp.call(
        "parse_quick_add",
        text="payer la facture d'électricité chaque 1er du mois p2 #Maison @admin @neuf",
    )
    parsed = result["data"]
    assert parsed["content"] == "payer la facture d'électricité"
    assert parsed["priority"] == "p2"
    assert parsed["project"] == "Maison"
    assert parsed["recurrence_rule"] == "FREQ=MONTHLY;BYMONTHDAY=1"
    assert parsed["new_labels"] == ["neuf"]
    assert result["summary"] == 'Understood as "payer la facture d\'électricité".'
    # Nothing is created.
    assert "payer la facture d'électricité" not in titles(mcp.call("find_tasks"))


def test_get_productivity(mcp: McpClient, data: dict[str, Any]) -> None:
    result = mcp.call("get_productivity", weeks=1)["data"]
    assert len(result["weeks"]) == 1
    assert sum(result["days"].values()) == result["weeks"][0]["count"]
    assert result["karma"]["level"] == "Beginner"
    assert result["karma"]["daily_goal"] == 5
    assert "project" not in result
    work = mcp.call("get_productivity", project="Work")["data"]["project"]
    assert (work["name"], work["completed"]) == ("Work", 1)
    assert work["total"] > 1


def test_get_completed(mcp: McpClient, data: dict[str, Any], session: Session) -> None:
    result = mcp.call("get_completed")
    assert titles(result) == ["Old chore"]
    assert "completed_at" in result["data"]["tasks"][0]
    assert titles(mcp.call("get_completed", project="Work")) == ["Old chore"]
    assert titles(mcp.call("get_completed", project="Maison")) == []
    yesterday = data["today"] - timedelta(days=1)
    assert titles(mcp.call("get_completed", until=yesterday.isoformat())) == []
    assert titles(mcp.call("get_completed", since=yesterday.isoformat())) == ["Old chore"]
    # A task completed without a time (imported data) is still listed.
    session.execute(update(Task).where(Task.id == data["done"]["id"]).values(completed_at=None))
    session.commit()
    assert "completed_at" not in mcp.call("get_completed")["data"]["tasks"][0]
