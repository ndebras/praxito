"""The MCP tools, with their annotations (MCP-06 to MCP-10)."""

import inspect
from collections.abc import Callable
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp_types import ToolAnnotations

from praxis.mcp import files, manage, read, write
from praxis.mcp.common import DESTRUCTIVE, IDEMPOTENT_WRITE, READ_ONLY, WRITE

TOOLS: list[tuple[Callable[..., Any], str, ToolAnnotations]] = [
    (read.get_overview, "Overview of today", READ_ONLY),
    (read.find_tasks, "Find tasks", READ_ONLY),
    (read.get_task, "Get a task", READ_ONLY),
    (read.find_comments, "Read comments", READ_ONLY),
    (read.find_projects, "Find projects", READ_ONLY),
    (read.find_sections, "Find sections", READ_ONLY),
    (read.find_labels, "Find labels", READ_ONLY),
    (read.run_filter, "Run a filter", READ_ONLY),
    (read.find_filters, "Find saved filters", READ_ONLY),
    (read.find_templates, "Find project templates", READ_ONLY),
    (read.parse_quick_add, "Preview a quick add sentence", READ_ONLY),
    (read.get_completed, "Completed tasks", READ_ONLY),
    (read.get_activity, "Activity log", READ_ONLY),
    (read.get_productivity, "Productivity", READ_ONLY),
    (write.add_tasks, "Add tasks", WRITE),
    (write.update_tasks, "Update tasks", IDEMPOTENT_WRITE),
    (write.complete_tasks, "Complete tasks", WRITE),
    (write.reopen_tasks, "Reopen tasks", IDEMPOTENT_WRITE),
    (write.move_tasks, "Move tasks", IDEMPOTENT_WRITE),
    (write.reschedule_tasks, "Reschedule tasks", IDEMPOTENT_WRITE),
    (write.add_reminder, "Add a reminder", WRITE),
    (write.postpone_reminder, "Postpone a reminder", WRITE),
    (write.add_comment, "Add a comment", WRITE),
    (files.add_attachment, "Attach a file", WRITE),
    (manage.manage_project, "Manage a project", WRITE),
    (manage.instantiate_template, "Create a project from a template", WRITE),
    (manage.manage_section, "Manage a section", WRITE),
    (manage.manage_label, "Manage a label", WRITE),
    (manage.manage_filter, "Manage a saved filter", WRITE),
    (manage.delete_tasks, "Delete tasks", DESTRUCTIVE),
    (
        manage.delete_object,
        "Delete a project, section, label, filter, reminder or comment",
        DESTRUCTIVE,
    ),
]


def register(server: MCPServer) -> None:
    for fn, title, annotations in TOOLS:
        server.add_tool(
            fn,
            title=title,
            description=inspect.cleandoc(fn.__doc__ or ""),
            annotations=annotations,
        )
