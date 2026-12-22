from .conftest import McpClient


def test_add_and_remove_reminders(mcp: McpClient) -> None:
    added = mcp.call("add_tasks", tasks=[{"text": "Call Bob tomorrow 15:00"}, {"text": "Read"}])
    timed, plain = (t["id"] for t in added["data"]["tasks"])
    before = mcp.call("add_reminder", task_id=timed, minutes_before=30)
    assert before["summary"] == "Reminder set for 'Call Bob': 30 min before."
    at = mcp.call("add_reminder", task_id=plain, at="tomorrow 9:00")
    assert at["summary"].startswith("Reminder set for 'Read': ") and at["summary"].endswith(
        "09:00."
    )
    assert mcp.call("add_reminder", task_id=plain, at="every day 9:00")["error"]
    assert mcp.call("add_reminder", task_id=plain, at="tomorrow")["error"]
    assert mcp.call("add_reminder", task_id=plain, minutes_before=10)["error"]

    task = mcp.call("get_task", task_id=timed)["data"]
    assert task["reminders"] == [{"id": before["data"]["id"], "at": None, "minutes_before": 30}]
    gone = mcp.call("delete_object", type="reminder", ref=before["data"]["id"])
    assert gone["error"] is False
    assert "reminders" not in mcp.call("get_task", task_id=timed)["data"]


def test_postpone_a_reminder(mcp: McpClient) -> None:
    added = mcp.call("add_tasks", tasks=[{"text": "Call Bob tomorrow 15:00"}, {"text": "Read"}])
    timed, plain = (t["id"] for t in added["data"]["tasks"])
    done = mcp.call("postpone_reminder", task_id=timed, at="tomorrow 14:50")
    assert done["summary"].startswith("Reminder of 'Call Bob' put off until ")
    assert done["summary"].endswith("14:50.")
    # The automatic one is skipped: what remains to postpone is the new one, which moves.
    again = mcp.call("postpone_reminder", task_id=timed, minutes=20)
    assert again["data"]["id"] == done["data"]["id"]
    assert len(mcp.call("get_task", task_id=timed)["data"]["reminders"]) == 1
    assert "no reminder" in mcp.call("postpone_reminder", task_id=plain, minutes=5)["summary"]
    assert mcp.call("postpone_reminder", task_id=timed)["error"]
