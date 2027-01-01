from dataclasses import dataclass
from datetime import datetime
from typing import Literal

Origin = Literal["web", "api", "mcp", "cli", "system"]


@dataclass(frozen=True)
class Actor:
    """Who makes a change: the owner, and the client it came through. `at` is when it was made,
    for a change made offline and received later; None: now."""

    user_id: str
    origin: Origin
    client: str | None = None
    at: datetime | None = None
