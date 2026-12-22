"""Read-only MCP tools (scope tasks:read)."""

from datetime import date, datetime, time, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from mcp.server.mcpserver.exceptions import ToolError
from mcp_types import CallToolResult
from pydantic import Field

from praxis import filters as language
from praxis.domain import (
    activity,
    comments,
    filters,
    insights,
    karma,
    labels,
    productivity,
    projects,
    quick_add,
    reminders,
    sections,
    tasks,
    templates,
    views,
)
from praxis.mcp import oauth
from praxis.mcp.common import (
    PAGE_SIZE,
    answer,
    comment_json,
    filter_json,
    label_json,
    object_names,
    paginate,
    project_json,
    section_json,
    task_json,
    template_json,
    transaction,
)

Cursor = Annotated[str | None, Field(description="next_cursor from the previous answer")]
Limit = Annotated[int, Field(ge=1, le=PAGE_SIZE, description=f"Page size, at most {PAGE_SIZE}")]
ProjectRef = Annotated[str | None, Field(description="Project id or exact name")]
Due = Literal["today", "overdue", "upcoming", "no_date"]


def get_overview() -> CallToolResult:
    """Today's agenda in one call: overdue and today's tasks (smart-sorted), deadlines
    past or within 7 days, the number of tasks waiting in the Inbox, and the projects.
    Start here to know where things stand.
    """
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        day = views.today(session, actor)
        all_projects = projects.list_projects(session, actor)
        names = {p.id: p.name for p in all_projects}
        due = views.today_tasks(session, actor, day)
        inbox_count = views.inbox_count(session, actor)
        overdue = [t for t in due if (views.local_due(t, zone)[0] or date.max) < day]
        deadlines = views.deadline_tasks(session, actor)
        data = {
            "today": day.isoformat(),
            "timezone": str(zone),
            "today_tasks": [task_json(t, names, zone) for t in due],
            "deadlines": [task_json(t, names, zone) for t in deadlines],
            "inbox_count": inbox_count,
            "projects": [project_json(p) for p in all_projects],
        }
    summary = (
        f"{day:%A %d/%m/%Y}: {len(due)} task(s) for today, {len(overdue)} of them overdue; "
        f"{len(deadlines)} deadline(s) past or within 7 days; "
        f"{inbox_count} in the Inbox; {len(all_projects)} project(s)."
    )
    return answer(summary, data)


def find_tasks(
    text: Annotated[
        str | None,
        Field(description="Words in the title or description (as prefixes, accents ignored)"),
    ] = None,
    project: ProjectRef = None,
    section: Annotated[
        str | None, Field(description="Section id or exact name (give the project too)")
    ] = None,
    label: Annotated[str | None, Field(description="Label name, without @")] = None,
    priority: Annotated[int | None, Field(ge=1, le=4, description="1 = p1 … 4 = p4")] = None,
    due: Annotated[
        Due | None,
        Field(
            description="today (today and overdue), overdue, upcoming (the next 7 days) or no_date"
        ),
    ] = None,
    due_from: Annotated[date | None, Field(description="Due on or after (YYYY-MM-DD)")] = None,
    due_until: Annotated[date | None, Field(description="Due on or before (YYYY-MM-DD)")] = None,
    cursor: Cursor = None,
    limit: Limit = PAGE_SIZE,
) -> CallToolResult:
    """Searches open tasks; every given criterion must match. Results are smart-sorted
    (date and time, then priority). Use get_completed for completed tasks.
    """
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        today = views.today(session, actor)
        has_date = None
        if due == "today":
            due_until = today
        elif due == "overdue":
            due_until = today - timedelta(days=1)
        elif due == "upcoming":
            due_from, due_until = today, today + timedelta(days=7)
        elif due == "no_date":
            has_date = False
        project_id = projects.resolve_project(session, actor, project).id if project else None
        section_id = (
            sections.resolve_section(session, actor, section, project_id).id if section else None
        )
        found = views.find_tasks(
            session,
            actor,
            text=text,
            project_id=project_id,
            section_id=section_id,
            label=label,
            priority=priority,
            due_from=due_from,
            due_until=due_until,
            has_date=has_date,
        )
        page, following = paginate(found, cursor, limit)
        names = object_names(session, actor)
        data = {"tasks": [task_json(t, names, zone) for t in page], "next_cursor": following}
    more = " More with next_cursor." if following else ""
    return answer(f"{len(found)} task(s) found, {len(page)} shown.{more}", data)


def get_task(
    task_id: Annotated[str, Field(description="Task id or short reference (T-42)")],
) -> CallToolResult:
    """One task with all its fields, its direct sub-tasks and its comments."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        task = tasks.get_task(session, actor, task_id)
        names = object_names(session, actor)
        data = task_json(task, names, zone)
        data["duration_minutes"] = task.duration_minutes
        data["created_at"] = task.created_at.isoformat(timespec="seconds")
        found = reminders.list_reminders(session, actor, task.id)
        if found:
            data["reminders"] = [
                {
                    "id": r.id,
                    "at": f"{r.remind_at.astimezone(zone):%Y-%m-%d %H:%M}" if r.remind_at else None,
                    "minutes_before": r.minutes_before,
                }
                for r in found
            ]
        minutes = reminders.automatic_minutes(session, task)
        if minutes is not None:
            data["automatic_reminder_minutes_before"] = minutes
        remarks = comments.list_comments(session, actor, task_id=task.id)
        if remarks:
            data["comments"] = [comment_json(c, zone) for c in remarks]
        children = views.subtasks(session, actor, task.id)
        data["subtasks"] = [task_json(t, names, zone) for t in children]
    return answer(f"Task {task.content!r}, {len(children)} sub-task(s).", data)


def find_comments(
    task_id: Annotated[str | None, Field(description="Task id")] = None,
    project: ProjectRef = None,
    cursor: Cursor = None,
    limit: Limit = PAGE_SIZE,
) -> CallToolResult:
    """Comments of a task, or of a project itself (not of its tasks), oldest first."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        project_id = projects.resolve_project(session, actor, project).id if project else None
        found = comments.list_comments(session, actor, task_id=task_id, project_id=project_id)
        page, following = paginate(found, cursor, limit)
        zone = views.user_zone(session, actor)
        data = {"comments": [comment_json(c, zone) for c in page], "next_cursor": following}
    return answer(f"{len(found)} comment(s), {len(page)} shown.", data)


def find_projects(
    text: Annotated[str | None, Field(description="Words in the name")] = None,
    include_archived: bool = False,
) -> CallToolResult:
    """Lists projects (sub-projects carry parent_id), in sidebar order."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = projects.list_projects(session, actor, include_archived=include_archived)
        if text:
            found = [p for p in found if text.strip().lower() in p.name.lower()]
        data = {"projects": [project_json(p) | {"archived": p.is_archived or None} for p in found]}
    data["projects"] = [{k: v for k, v in p.items() if v is not None} for p in data["projects"]]
    return answer(f"{len(found)} project(s).", data)


def find_sections(
    project: ProjectRef = None,
    include_archived: bool = False,
) -> CallToolResult:
    """Lists sections in their order, of one project or of every project."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        project_id = projects.resolve_project(session, actor, project).id if project else None
        found = sections.list_sections(
            session, actor, project_id, include_archived=include_archived
        )
        names = object_names(session, actor)
        data = {"sections": [section_json(s, names) for s in found]}
    return answer(f"{len(found)} section(s).", data)


def find_labels(
    text: Annotated[str | None, Field(description="Words in the name")] = None,
) -> CallToolResult:
    """Lists labels."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = labels.list_labels(session, actor)
        if text:
            found = [label for label in found if text.strip().lower() in label.name.lower()]
        data = {"labels": [label_json(label) for label in found]}
    return answer(f"{len(found)} label(s).", data)


def find_filters() -> CallToolResult:
    """Lists the saved filters, with their queries. Run one with run_filter."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = filters.list_filters(session, actor)
        data = {"filters": [filter_json(f) for f in found]}
    return answer(f"{len(found)} saved filter(s).", data)


def find_templates() -> CallToolResult:
    """Lists the project templates. Create a project from one with instantiate_template;
    `dated` says whether its tasks have dates, which count from a start date."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = templates.list_templates(session, actor)
        data = {"templates": [template_json(t) for t in found]}
    return answer(f"{len(found)} template(s).", data)


def run_filter(
    query: Annotated[
        str | None,
        Field(
            max_length=1000,
            description=(
                "A filter query: terms joined by & (and), | (or), ! (not) and parentheses; "
                "commas give separate lists. Terms: today, tomorrow, overdue, '7 days', "
                "'-3 days', 'no date', 'no time', recurring, 'date before: <date>', "
                "'deadline before: <date>', 'no deadline', p1-p4, #Project, ##Project "
                "(with sub-projects), /Section, @label (* as wildcard), 'no labels', "
                "subtask, 'created after: <date>', completed, 'completed after: <date>', "
                "'search: <words>', all. Example: '(today | overdue) & #Work & !@waiting'"
            ),
        ),
    ] = None,
    saved: Annotated[str | None, Field(description="A saved filter's id or name")] = None,
    cursor: Cursor = None,
    limit: Limit = PAGE_SIZE,
) -> CallToolResult:
    """Runs a filter query, or a saved filter, and returns the matching tasks,
    smart-sorted, one list per comma-separated part. Open tasks only, unless a term
    speaks of completion. An invalid query is refused with its cause and position.
    """
    if (query is None) == (saved is None):
        raise ToolError("give either a query or a saved filter")
    with transaction(oauth.SCOPE_READ) as (session, actor):
        if saved is not None:
            query = filters.resolve_filter(session, actor, saved).query
        assert query is not None  # noqa: S101 (one of the two is given)
        results = language.run(session, actor, query)
        zone = views.user_zone(session, actor)
        names = object_names(session, actor)
        groups, following = [], None
        for result in results:
            page, more = paginate(result.tasks, cursor, limit)
            following = following or more
            groups.append(
                {
                    "query": result.query,
                    "count": len(result.tasks),
                    "tasks": [task_json(t, names, zone) for t in page],
                }
            )
        data = {"query": query, "groups": groups, "next_cursor": following}
    counts = ", ".join(f"{g['count']} for {g['query']!r}" for g in groups)
    more_text = " More with next_cursor." if following else ""
    return answer(f"Task(s) found: {counts}.{more_text}", data)


def parse_quick_add(
    text: Annotated[str, Field(max_length=2000, description="A sentence in English or French")],
) -> CallToolResult:
    """Shows how Praxito understands a quick add sentence, without creating anything:
    title, date and time, recurrence, priority (p1-p4), #project, @labels, {deadline},
    !30min (a reminder before the time).
    """
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = quick_add.preview(session, actor, text)
    r = found.result
    data = {
        "content": r.content,
        "priority": f"p{r.priority}" if r.priority else None,
        "project": found.project.name if found.project else None,
        "labels": r.labels or None,
        "new_labels": found.new_labels or None,
        "due_date": r.due_date,
        "due_time": f"{r.due_time:%H:%M}" if r.due_time else None,
        "recurrence": r.recurrence_text,
        "recurrence_rule": r.recurrence_rule,
        "from_completion": r.recurrence_from_completion or None,
        "recurrence_until": r.recurrence_until,
        "deadline": r.deadline_date,
        "duration_minutes": r.duration_minutes,
        "reminders_minutes_before": r.reminders or None,
    }
    data = {key: value for key, value in data.items() if value is not None}
    return answer(f"Understood as {r.content!r}.", data)


def _start_of(day: date, zone: ZoneInfo) -> datetime:
    return datetime.combine(day, time.min, zone)


def get_completed(
    since: Annotated[date | None, Field(description="Completed on or after (YYYY-MM-DD)")] = None,
    until: Annotated[date | None, Field(description="Completed on or before (YYYY-MM-DD)")] = None,
    project: ProjectRef = None,
    cursor: Cursor = None,
    limit: Limit = PAGE_SIZE,
) -> CallToolResult:
    """Completed tasks, most recent first. Days are read in the user's zone."""
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        project_id = projects.resolve_project(session, actor, project).id if project else None
        found = views.completed_tasks(
            session,
            actor,
            since=_start_of(since, zone) if since else None,
            until=_start_of(until + timedelta(days=1), zone) if until else None,
            project_id=project_id,
        )
        page, following = paginate(found, cursor, limit)
        names = object_names(session, actor)
        items = []
        for task in page:
            item = task_json(task, names, zone)
            if task.completed_at is not None:
                item["completed_at"] = f"{task.completed_at.astimezone(zone):%Y-%m-%d %H:%M}"
            items.append(item)
        data = {"tasks": items, "next_cursor": following}
    return answer(f"{len(found)} completed task(s), {len(page)} shown.", data)


def get_productivity(
    weeks: Annotated[int, Field(ge=1, le=52, description="How many weeks, this one included")] = 4,
    project: ProjectRef = None,
) -> CallToolResult:
    """How many tasks were completed by day, by week (from Monday) and by project. Each
    completion of a recurring task counts. Also gives the Karma: points, level, goals and
    streaks. With a project, also its insights: progress, tasks at risk (overdue or with a
    deadline within 48 hours) and this week compared to the last.
    Use it for "how was my week?"; get_completed gives the tasks themselves.
    """
    with transaction(oauth.SCOPE_READ) as (session, actor):
        found = productivity.productivity(session, actor, weeks)
        score = karma.karma(session, actor)
        focus = None
        if project:
            one = projects.resolve_project(session, actor, project)
            seen = insights.project_insights(session, actor, one.id)
            zone = views.user_zone(session, actor)
            names = object_names(session, actor)
            focus = {
                "name": names[one.id],
                "completed": seen.completed,
                "total": seen.total,
                "percent": seen.percent,
                "at_risk": [task_json(t, names, zone) for t in seen.at_risk],
                "completed_this_week": seen.this_week,
                "completed_last_week": seen.last_week,
            }
    this_week = found.weeks[productivity.monday(found.today)]
    data = {
        "today": found.today.isoformat(),
        "days": {day.isoformat(): count for day, count in found.days.items() if count},
        "weeks": [{"start": day.isoformat(), "count": n} for day, n in found.weeks.items()],
        "projects": [{"name": p.name, "count": p.count} for p in found.projects],
        "karma": {
            "points": score.points,
            "level": karma.LEVELS[score.level][1],
            "daily_goal": score.goal.daily,
            "weekly_goal": score.goal.weekly,
            "streak_days": score.daily_streak.current,
            "best_streak_days": score.daily_streak.best,
            "streak_weeks": score.weekly_streak.current,
        },
    }
    if focus:
        data["project"] = focus
    return answer(
        f"{found.days[found.today]} task(s) completed today, {this_week} this week, "
        f"{sum(found.weeks.values())} in {weeks} week(s). "
        f"Karma: {score.points} points, {score.daily_streak.current} day(s) in a row.",
        data,
    )


def get_activity(
    task: Annotated[str | None, Field(description="Only this task's history (task id)")] = None,
    type: Annotated[
        Literal["task", "project", "section", "label", "filter", "comment"] | None,
        Field(description="Only changes to this kind of object"),
    ] = None,
    origin: Annotated[
        Literal["web", "api", "mcp", "cli", "system"] | None,
        Field(description="Only changes made from there"),
    ] = None,
    days: Annotated[int, Field(ge=1, le=365, description="How many days back")] = 7,
    cursor: Cursor = None,
    limit: Limit = PAGE_SIZE,
) -> CallToolResult:
    """What changed, latest first: who changed what (origin: web, api, mcp…; client:
    the MCP client or API token), with the fields before and after. Use it to answer
    "what did I do yesterday?" or "when was this task moved?".
    """
    with transaction(oauth.SCOPE_READ) as (session, actor):
        zone = views.user_zone(session, actor)
        since = _start_of(views.today(session, actor) - timedelta(days=days - 1), zone)
        named = tasks.find_task(session, actor, task) if task else None
        found = activity.list_events(
            session,
            actor,
            object_type=type,
            object_id=named.id if named else task,
            origin=origin,
            since=since,
            limit=10_000,
        )
        page, following = paginate(found, cursor, limit)
        names = activity.titles(session, page)
        items = []
        for event in page:
            item = {
                "at": f"{event.occurred_at.astimezone(zone):%Y-%m-%d %H:%M}",
                "type": event.object_type,
                "id": event.object_id,
                "title": names[event.id],
                "action": event.action,
                "origin": event.origin,
                "client": event.client,
                "before": event.before if event.action == "updated" else None,
                "after": event.after if event.action == "updated" else None,
            }
            items.append({k: v for k, v in item.items() if v is not None})
        data = {"events": items, "next_cursor": following}
    more = " More with next_cursor." if following else ""
    return answer(f"{len(found)} change(s) in {days} day(s), {len(page)} shown.{more}", data)
