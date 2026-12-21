"""Personal API tokens (API-02): for scripts and other apps, sent as a bearer token.

A token reads, or reads and writes, everything its owner can; it cannot manage tokens.
Only its SHA-256 is stored; the token is shown once. Revoked or expired tokens stop
working at once.
"""

import hashlib
import secrets
from datetime import datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain.actor import Actor
from praxis.domain.common import clean_name
from praxis.domain.errors import InvalidError, NotFoundError
from praxis.models import ApiToken

PREFIX = "praxis_"
MAX_DAYS = 366
# Last use is written at most this often, to spare a write per request.
TOUCH_EVERY = timedelta(minutes=5)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def create_token(
    session: Session, actor: Actor, name: str, *, can_write: bool = True, days: int | None = None
) -> tuple[ApiToken, str]:
    """A new token and its secret value, which is not kept."""
    if days is not None and not 1 <= days <= MAX_DAYS:
        raise InvalidError(
            f"a token lasts 1 to {MAX_DAYS} days", field="days", expected=f"1 to {MAX_DAYS}"
        )
    secret = PREFIX + secrets.token_urlsafe(32)
    token = ApiToken(
        owner_id=actor.user_id,
        name=clean_name(name, field="name", max_length=100),
        token_hash=_hash(secret),
        prefix=secret[: len(PREFIX) + 4],
        can_write=can_write,
        expires_at=utcnow() + timedelta(days=days) if days else None,
    )
    session.add(token)
    session.flush()
    return token, secret


def list_tokens(session: Session, actor: Actor) -> list[ApiToken]:
    """Tokens not revoked, newest first."""
    query = select(ApiToken).where(
        ApiToken.owner_id == actor.user_id, ApiToken.revoked_at.is_(None)
    )
    return list(session.scalars(query.order_by(ApiToken.created_at.desc(), ApiToken.id.desc())))


def revoke_token(session: Session, actor: Actor, token_id: str) -> None:
    token = session.get(ApiToken, token_id)
    if token is None or token.owner_id != actor.user_id or token.revoked_at is not None:
        raise NotFoundError(f"token {token_id} not found", field="token_id")
    token.revoked_at = utcnow()
    session.flush()


def authenticate(session: Session, secret: str, now: datetime | None = None) -> ApiToken | None:
    """The live token with this value, its last use updated; None otherwise."""
    if not secret.startswith(PREFIX):
        return None
    token = session.scalars(select(ApiToken).where(ApiToken.token_hash == _hash(secret))).first()
    now = now or utcnow()
    if token is None or token.revoked_at is not None:
        return None
    if token.expires_at is not None and token.expires_at <= now:
        return None
    if token.last_used_at is None or now - token.last_used_at >= TOUCH_EVERY:
        token.last_used_at = now
        session.commit()
    return token
