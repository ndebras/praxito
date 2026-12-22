from datetime import date, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.models import ActivityEvent, IdempotencyKey

from .conftest import McpClient
from .test_mcp_read import rest


def today(mcp: McpClient) -> date:
    return date.fromisoformat(mcp.call("get_overview")["data"]["today"])


def one(result: dict[str, Any]) -> dict[str, Any]:
    assert not result["error"], result["summary"]
    tasks: list[dict[str, Any]] = result["data"]["tasks"]
    assert len(tasks) == 1
    return tasks[0]


def test_acceptance_scenario(mcp: McpClient, session: Session) -> None:
    """The V1.0 acceptance sentence creates the right recurring task."""
    rest(mcp, "/api/v1/projects", name="Maison")
    result = mcp.call(
        "add_tasks",
        tasks=[{"text": "payer la facture d'électricité chaque 1er du mois p2 #Maison"}],
    )
    task = one(result)
    assert result["summary"] == "Created 1 task(s)."
    assert task["content"] == "payer la facture d'électricité"
    assert task["project"] == "Maison"
    assert task["priority"] == "p2"
    assert task["recurrence"] == "chaque 1er du mois"
    assert task["due"].endswith("-01")
    event = session.scalars(
        select(ActivityEvent).where(
            ActivityEvent.action == "created", ActivityEvent.object_type == "task"
        )
    ).one()
    assert (event.origin, event.client) == ("mcp", "claude.ai")


def test_add_with_fields(mcp: McpClient) -> None:
    rest(mcp, "/api/v1/projects", name="Work")
    day = today(mcp)
    created = mcp.call(
        "add_tasks",
        tasks=[
            {
                "content": "Write the report",
                "project": "work",
                "priority": 1,
                "due": "tomorrow 15:00",
                "labels": ["deep"],
                "deadline": (day + timedelta(days=5)).isoformat(),
                "duration_minutes": 90,
                "description": "Q4",
            },
            {"text": "call Bob @calls", "priority": 3},
        ],
    )["data"]["tasks"]
    report, call = created
    assert report["due"] == f"{(day + timedelta(days=1)).isoformat()} 15:00"
    assert report["project"] == "Work" and report["priority"] == "p1"
    assert report["labels"] == ["deep"] and report["description"] == "Q4"
    assert call == {
        "id": call["id"],
        "ref": "T-2",
        "content": "call Bob",
        "project": "Inbox",
        "priority": "p3",
        "labels": ["calls"],
    }
    sub = one(mcp.call("add_tasks", tasks=[{"content": "Outline", "parent_id": report["id"]}]))
    assert sub["parent_id"] == report["id"] and sub["project"] == "Work"


def test_batch_is_all_or_nothing(mcp: McpClient) -> None:
    result = mcp.call(
        "add_tasks", tasks=[{"content": "Fine"}, {"content": "Bad", "due": "sometime maybe"}]
    )
    assert result["error"]
    assert (
        "item 2: not understood as a date: 'sometime maybe'; nothing was changed"
        in (result["summary"])
    )
    assert "field due" in result["summary"]
    assert mcp.call("find_tasks")["data"]["tasks"] == []
    empty = mcp.call("add_tasks", tasks=[{"description": "no title"}])
    assert empty["error"] and "a task needs text or content" in empty["summary"]
    too_many = mcp.call("complete_tasks", ids=["x"] * 51)
    assert too_many["error"]


def test_idempotency_key(mcp: McpClient, session: Session) -> None:
    first = mcp.call("add_tasks", tasks=[{"content": "Once"}], idempotency_key="k1")
    again = mcp.call("add_tasks", tasks=[{"content": "Once"}], idempotency_key="k1")
    assert again["summary"] == "Already done with this idempotency key: Created 1 task(s)."
    assert again["data"] == first["data"]
    assert len(mcp.call("find_tasks")["data"]["tasks"]) == 1
    other = mcp.call("complete_tasks", ids=[one(first)["id"]], idempotency_key="k1")
    assert other["error"] and "already used by add_tasks" in other["summary"]
    assert session.scalars(select(IdempotencyKey)).one().tool == "add_tasks"


def test_update_tasks(mcp: McpClient) -> None:
    task = one(mcp.call("add_tasks", tasks=[{"text": "Plan trip tomorrow p2 @travel"}]))
    updated = one(
        mcp.call(
            "update_tasks",
            changes=[
                {
                    "id": task["id"],
                    "content": "Plan the trip",
                    "priority": 4,
                    "labels": [],
                    "description": "Rome",
                }
            ],
        )
    )
    assert updated["content"] == "Plan the trip" and updated["priority"] == "p4"
    assert "labels" not in updated and updated["due"] == task["due"]
    cleared = one(
        mcp.call("update_tasks", changes=[{"id": task["id"], "due": "", "description": None}])
    )
    assert "due" not in cleared and "description" not in cleared
    recurring = one(mcp.call("update_tasks", changes=[{"id": task["id"], "due": "every monday"}]))
    assert recurring["recurrence"] == "every monday"
    missing = mcp.call("update_tasks", changes=[{"id": "nope", "priority": 1}])
    assert missing["error"] and "task nope not found" in missing["summary"]


def test_complete_and_reopen(mcp: McpClient) -> None:
    created = mcp.call(
        "add_tasks", tasks=[{"content": "Once"}, {"content": "Water plants", "due": "every day"}]
    )["data"]["tasks"]
    once, plants = created
    result = mcp.call("complete_tasks", ids=[once["id"], plants["id"]])
    assert result["summary"] == "Completed 1 task(s), moved 1 recurring task(s) to their next date."
    done, moved = result["data"]["tasks"]
    assert done["completed"] is True
    assert "completed" not in moved and moved["due"] > plants["due"]
    assert mcp.call("complete_tasks", ids=[once["id"]])["summary"] == "Completed 1 task(s)."
    reopened = one(mcp.call("reopen_tasks", ids=[once["id"]]))
    assert "completed" not in reopened


def test_move_tasks(mcp: McpClient) -> None:
    rest(mcp, "/api/v1/projects", name="Home")
    parent, child = mcp.call("add_tasks", tasks=[{"content": "Parent"}, {"content": "Child"}])[
        "data"
    ]["tasks"]
    moved = one(mcp.call("move_tasks", ids=[parent["id"]], project="Home"))
    assert moved["project"] == "Home"
    under = one(mcp.call("move_tasks", ids=[child["id"]], parent_id=parent["id"]))
    assert under["parent_id"] == parent["id"] and under["project"] == "Home"
    out = one(mcp.call("move_tasks", ids=[child["id"]], to_top_level=True))
    assert "parent_id" not in out and out["project"] == "Home"
    nothing = mcp.call("move_tasks", ids=[child["id"]])
    assert (
        nothing["error"]
        and "give project, section, parent_id or to_top_level" in nothing["summary"]
    )


def test_reschedule_keeps_the_series(mcp: McpClient) -> None:
    day = today(mcp)
    standup, call = mcp.call(
        "add_tasks",
        tasks=[
            {"content": "Standup", "due": "every monday 9:30"},
            {"content": "Call", "due": "today 14:00"},
        ],
    )["data"]["tasks"]
    result = mcp.call("reschedule_tasks", ids=[standup["id"], call["id"]], due="in 2 days")
    standup2, call2 = result["data"]["tasks"]
    later = (day + timedelta(days=2)).isoformat()
    assert standup2["recurrence"] == "every monday"
    assert standup2["due"] == f"{later} 09:30"
    assert call2["due"] == f"{later} 14:00"
    at = one(mcp.call("reschedule_tasks", ids=[call["id"]], due="tomorrow 8:00"))
    assert at["due"] == f"{(day + timedelta(days=1)).isoformat()} 08:00"
    series = one(mcp.call("reschedule_tasks", ids=[call["id"]], due="every friday"))
    assert series["recurrence"] == "every friday"
    undated = one(mcp.call("reschedule_tasks", ids=[call["id"]], due=""))
    assert "due" not in undated and "recurrence" not in undated


def test_write_tools_need_the_write_scope(app_client: Any) -> None:
    reader = McpClient(app_client).connect(scopes=["tasks:read"])
    result = reader.call("add_tasks", tasks=[{"content": "x"}])
    assert result["error"] and "tasks:write" in result["summary"]
    tools = {tool["name"]: tool for tool in reader.rpc("tools/list").json()["result"]["tools"]}
    assert tools["add_tasks"]["annotations"]["readOnlyHint"] is False
    assert tools["update_tasks"]["annotations"]["idempotentHint"] is True
    assert tools["complete_tasks"]["annotations"]["idempotentHint"] is False


def test_reschedule_all_overdue(mcp: McpClient) -> None:
    day = today(mcp)
    late = (day - timedelta(days=2)).isoformat()
    mcp.call(
        "add_tasks",
        tasks=[
            {"content": "Late", "due": f"{late} 10:00"},
            {"content": "Fine", "due": "tomorrow"},
            {"content": "Ship", "deadline": (day + timedelta(days=1)).isoformat()},
        ],
    )
    overview = mcp.call("get_overview")
    assert [t["content"] for t in overview["data"]["deadlines"]] == ["Ship"]
    assert "1 deadline(s)" in overview["summary"]
    moved = mcp.call("reschedule_tasks", all_overdue=True)
    assert [t["due"] for t in moved["data"]["tasks"]] == [f"{day.isoformat()} 10:00"]
    nothing = mcp.call("reschedule_tasks")
    assert nothing["error"] and "give ids or all_overdue" in nothing["summary"]
