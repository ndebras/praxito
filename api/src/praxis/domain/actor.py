from dataclasses import dataclass
from typing import Literal

Origin = Literal["web", "api", "mcp", "cli", "system"]


@dataclass(frozen=True)
class Actor:
    """Who makes a change: the owner, and the client it came through."""

    user_id: str
    origin: Origin
    client: str | None = None
