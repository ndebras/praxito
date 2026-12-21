"""MCP resources and prompts (MCP-04, MCP-05)."""

import json
from collections.abc import Callable
from datetime import timedelta
from typing import Any

from mcp.server.mcpserver import MCPServer

from praxis import filters as language
from praxis.domain import filters, projects, views
from praxis.mcp import oauth
from praxis.mcp.common import object_names, task_json, transaction


def _dump(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, separators=(",", ":"), default=str)


def today_resource() -> str:
    """Overdue and today's open tasks, smart-sorted."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        day = views.today(session, actor)
        names = object_names(session, actor)
        due = views.today_tasks(session, actor, day)
        return _dump({"today": day, "tasks": [task_json(t, names, zone) for t in due]})


def upcoming_resource() -> str:
    """Open tasks of the next 7 days, from today on (overdue ones left out)."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        day = views.today(session, actor)
        names = object_names(session, actor)
        due = views.find_tasks(session, actor, due_from=day, due_until=day + timedelta(days=7))
        return _dump({"from": day, "tasks": [task_json(t, names, zone) for t in due]})


def project_resource(id: str) -> str:
    """A project and its open tasks, in manual order."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        project = projects.get_project(session, actor, id)
        found = views.project_tasks(session, actor, project.id)
        names = {project.id: project.name}
        return _dump({"project": project.name, "tasks": [task_json(t, names, zone) for t in found]})


def filter_resource(id: str) -> str:
    """A saved filter and the open tasks it finds, smart-sorted."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        saved = filters.get_filter(session, actor, id)
        names = object_names(session, actor)
        groups = [
            {"query": r.query, "tasks": [task_json(t, names, zone) for t in r.tasks]}
            for r in language.run(session, actor, saved.query)
        ]
        return _dump({"filter": saved.name, "query": saved.query, "groups": groups})


def plan_my_day() -> str:
    """Plan today from overdue, today's and Inbox tasks."""
    return (
        "Help me plan my day in Praxito. Call get_overview, then find_tasks with "
        "due='today'. Propose a realistic order for today, flag what is overdue, and "
        "suggest what to move to another day with reschedule_tasks. Ask before changing "
        "anything."
    )


def weekly_review() -> str:
    """Review the past week and prepare the next one."""
    return (
        "Run my weekly review in Praxito. Use get_completed for the last 7 days, "
        "find_tasks with due='overdue', due='upcoming' and due='no_date', and "
        "find_projects. Summarise what got done, what slipped and which projects have no "
        "next action, then propose changes. Ask before changing anything."
    )


def triage_inbox() -> str:
    """Sort the Inbox: project, date and priority for each task."""
    return (
        "Help me empty my Praxito Inbox. Call find_projects and find_labels, then "
        "find_tasks with project='Inbox'. For each task, propose a project, a date and a "
        "priority (p1 to p4), or deletion. Once I agree, apply it with move_tasks, "
        "update_tasks and delete_tasks."
    )


def register(server: MCPServer) -> None:
    resources: list[tuple[str, Callable[..., str], str]] = [
        ("praxis://today", today_resource, "today"),
        ("praxis://upcoming", upcoming_resource, "upcoming"),
        ("praxis://project/{id}", project_resource, "project"),
        ("praxis://filter/{id}", filter_resource, "filter"),
    ]
    for uri, resource, name in resources:
        server.resource(uri, name=name, mime_type="application/json")(resource)
    for prompt, title in (
        (plan_my_day, "Plan my day"),
        (weekly_review, "Weekly review"),
        (triage_inbox, "Triage the Inbox"),
    ):
        server.prompt(title=title)(prompt)
