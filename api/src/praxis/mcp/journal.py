"""Journal and rate limit of MCP tool calls (MCP-13).

Every call is written to `mcp_calls` once it ends, ok or not, in its own transaction:
a refused or failed call is logged too. A user gets at most RATE_LIMIT calls a minute,
counted in this process (one per environment); beyond that a call is refused, and logged.
"""

import functools
import json
import threading
import time
from collections import defaultdict, deque
from typing import Any

import anyio.to_thread
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from praxis.db import get_session_factory
from praxis.mcp import common, oauth
from praxis.models import McpCall

RATE_LIMIT = 120
WINDOW = 60.0
ARGUMENTS_MAX = 2000

_calls: dict[str, deque[float]] = defaultdict(deque)
_lock = threading.Lock()


def reset() -> None:
    """Forgets the counts (tests)."""
    with _lock:
        _calls.clear()


def _caller() -> tuple[str, str | None] | None:
    """The user and client of the call, when known (a refused token is not logged)."""
    token = get_access_token()
    if token is not None and token.subject is not None:
        return str(token.subject), oauth.client_name(token.client_id) or token.client_id
    local = common.local_actor()
    if local is not None:
        return local.user_id, local.client
    return None


def check_rate(user_id: str, now: float | None = None) -> None:
    """Counts a call; raises ToolError past RATE_LIMIT calls in the last WINDOW seconds."""
    now = time.monotonic() if now is None else now
    with _lock:
        recent = _calls[user_id]
        while recent and recent[0] <= now - WINDOW:
            recent.popleft()
        if len(recent) >= RATE_LIMIT:
            wait = int(recent[0] + WINDOW - now) + 1
            raise ToolError(f"too many calls: at most {RATE_LIMIT} a minute; try again in {wait} s")
        recent.append(now)


def _arguments(kwargs: dict[str, Any]) -> str:
    encoded = kwargs.get("content_base64")
    if isinstance(encoded, str):  # a whole file says nothing here, and hides the rest
        kwargs = kwargs | {"content_base64": f"<{len(encoded)} characters>"}
    text = json.dumps(kwargs, ensure_ascii=False, separators=(",", ":"), default=str)
    return text if len(text) <= ARGUMENTS_MAX else text[: ARGUMENTS_MAX - 1] + "…"


def _write(
    caller: tuple[str, str | None],
    tool: str,
    arguments: dict[str, Any],
    error: str | None,
    started: float,
) -> None:
    with get_session_factory()() as session:
        session.add(
            McpCall(
                owner_id=caller[0],
                client=caller[1],
                tool=tool,
                arguments=_arguments(arguments),
                ok=error is None,
                error=error[:500] if error else None,
                duration_ms=round((time.monotonic() - started) * 1000),
            )
        )
        session.commit()


def install(server: MCPServer) -> None:
    """Journals and rate-limits every tool call of `server`, including calls refused
    before the tool runs (unknown tool, invalid arguments)."""
    call_tool = server.call_tool

    async def journaled(name: str, arguments: dict[str, Any], context: Any = None) -> Any:
        caller = _caller()
        started = time.monotonic()
        error: str | None = None
        try:
            if caller is not None:
                check_rate(caller[0])
            return await call_tool(name, arguments, context)
        except Exception as failure:
            error = str(failure) or type(failure).__name__
            raise
        finally:
            if caller is not None:
                await anyio.to_thread.run_sync(
                    functools.partial(_write, caller, name, arguments, error, started)
                )

    server.call_tool = journaled  # type: ignore[method-assign]
