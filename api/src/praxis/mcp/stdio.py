"""Local MCP server over stdio (MCP-03), for Claude Desktop or Claude Code on a machine
that holds the database: `praxito-mcp`, with PRAXIS_DATABASE_URL set.

There is no OAuth here: whoever can start the process can already read the database.
It acts as the first allowed GitHub account (or PRAXIS_MCP_GITHUB_ID), which must have
signed in once.
"""

import os
import sys

from sqlalchemy import select

from praxis.db import get_session_factory
from praxis.domain.actor import Actor
from praxis.mcp.common import use_local_actor
from praxis.mcp.server import build_server
from praxis.models import User
from praxis.settings import get_settings


def local_actor() -> Actor | None:
    settings = get_settings()
    configured = os.environ.get("PRAXIS_MCP_GITHUB_ID")
    github_id = int(configured) if configured else next(iter(settings.allowed_github_ids), None)
    with get_session_factory()() as session:
        user = session.scalars(select(User).where(User.github_id == github_id)).one_or_none()
        return Actor(user_id=user.id, origin="mcp", client="stdio") if user else None


def main() -> None:  # pragma: no cover - runs the server until stdin closes
    actor = local_actor()
    if actor is None:
        sys.exit("praxito-mcp: no such user yet; sign in once in the web app first")
    use_local_actor(actor)
    build_server(get_settings(), None).run("stdio")
