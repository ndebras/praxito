"""Accounts: created on first GitHub sign-in, with their settings and Inbox."""

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from praxis.models import Project, User, UserSettings

INBOX_NAME = "Inbox"


def _find(session: Session, github_id: int) -> User | None:
    return session.scalars(select(User).where(User.github_id == github_id)).one_or_none()


def ensure_user(session: Session, *, github_id: int, github_login: str) -> User:
    """The user for this GitHub account, created with an Inbox on first sign-in.

    Two first sign-ins at once (several tabs) may both try to create the user: the
    loser of that race takes the account the other one created.
    """
    user = _find(session, github_id)
    if user is None:
        try:
            with session.begin_nested():
                user = User(github_id=github_id, github_login=github_login, settings=UserSettings())
                session.add(user)
                session.flush()
                session.add(Project(owner_id=user.id, name=INBOX_NAME, is_inbox=True))
                session.flush()
            return user
        except IntegrityError:
            user = _find(session, github_id)
            if user is None:  # pragma: no cover - the conflict was on something else
                raise
    if user.github_login != github_login:
        user.github_login = github_login
        session.flush()
    return user
