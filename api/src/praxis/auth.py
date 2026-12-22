"""Sign-in with GitHub, browser sessions and CSRF protection (API-02, section 13).

Flow: /auth/login redirects to GitHub with a random `state` kept in the session;
/auth/callback checks it, exchanges the code, reads the GitHub user and lets in only
the allowed account ids. The session cookie is signed, HttpOnly, SameSite=Lax and,
outside local development, Secure. Unsafe requests must echo the session's CSRF
token in the X-CSRF-Token header.
"""

import logging
import secrets
from dataclasses import dataclass
from typing import Annotated
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from starlette.middleware.sessions import SessionMiddleware

from praxis.db import get_session
from praxis.domain import tokens
from praxis.domain.actor import Actor, Origin
from praxis.domain.users import ensure_user
from praxis.models import User
from praxis.settings import Settings, get_settings

logger = logging.getLogger(__name__)

GITHUB_AUTHORIZE_URL = "https://github.com/login/oauth/authorize"
GITHUB_TOKEN_URL = "https://github.com/login/oauth/access_token"  # noqa: S105 (a URL)
GITHUB_USER_URL = "https://api.github.com/user"
CSRF_HEADER = "X-CSRF-Token"
CLIENT_HEADER = "X-Praxito-Client"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}

router = APIRouter(tags=["auth"])


@dataclass(frozen=True)
class GitHubUser:
    id: int
    login: str


class GitHubError(Exception):
    pass


class GitHubClient:
    """The two GitHub calls of the OAuth web flow."""

    def __init__(self, settings: Settings, transport: httpx.BaseTransport | None = None):
        if settings.github_client_id is None or settings.github_client_secret is None:
            raise GitHubError("GitHub sign-in is not configured")
        self.client_id = settings.github_client_id
        self.client_secret = settings.github_client_secret.get_secret_value()
        self.http = httpx.Client(transport=transport, timeout=10)

    def exchange_code(self, code: str, redirect_uri: str) -> str:
        response = self.http.post(
            GITHUB_TOKEN_URL,
            headers={"Accept": "application/json"},
            data={
                "client_id": self.client_id,
                "client_secret": self.client_secret,
                "code": code,
                "redirect_uri": redirect_uri,
            },
        )
        token = response.json().get("access_token") if response.is_success else None
        if not token:
            raise GitHubError(f"code exchange failed ({response.status_code})")
        return str(token)

    def get_user(self, token: str) -> GitHubUser:
        response = self.http.get(
            GITHUB_USER_URL,
            headers={"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"},
        )
        if not response.is_success:
            raise GitHubError(f"reading the GitHub user failed ({response.status_code})")
        data = response.json()
        return GitHubUser(id=int(data["id"]), login=str(data["login"]))


def get_github_client(settings: Annotated[Settings, Depends(get_settings)]) -> GitHubClient:
    try:
        return GitHubClient(settings)
    except GitHubError:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "GitHub sign-in is not configured"
        ) from None


def signing_key(settings: Settings) -> str:
    """The key that signs sessions and other short-lived browser data."""
    secret = settings.session_secret
    if secret is None:
        if not settings.is_local:
            logger.warning("PRAXIS_SESSION_SECRET is not set: sessions end at each restart")
        return secrets.token_urlsafe(48)
    return secret.get_secret_value()


def install_sessions(app: FastAPI, settings: Settings, key: str) -> None:
    app.add_middleware(
        SessionMiddleware,
        secret_key=key,
        session_cookie="praxis_session",
        max_age=settings.session_max_age_days * 24 * 3600,
        same_site="lax",
        https_only=not settings.is_local,
    )


def _callback_url(settings: Settings) -> str:
    return settings.base_url.rstrip("/") + "/auth/callback"


# The session is a cookie, which browsers drop above 4 KB: sign-in would then fail.
NEXT_MAX = 2000


def _safe_next(target: str | None) -> str:
    """Only local paths: never redirect to another site after sign-in."""
    if not target or len(target) > NEXT_MAX:
        return "/"
    if not target.startswith("/") or target.startswith("//") or "\\" in target:
        return "/"
    return target


def _sign_in(request: Request, user: User) -> None:
    request.session.clear()
    request.session["user_id"] = user.id
    request.session["csrf"] = secrets.token_urlsafe(32)


@router.get("/auth/login", include_in_schema=False)
def login(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    github: Annotated[GitHubClient, Depends(get_github_client)],
    next: str | None = None,
) -> RedirectResponse:
    state = secrets.token_urlsafe(32)
    request.session["oauth_state"] = state
    request.session["next"] = _safe_next(next)
    query = urlencode(
        {
            "client_id": github.client_id,
            "redirect_uri": _callback_url(settings),
            "state": state,
            "allow_signup": "false",
        }
    )
    return RedirectResponse(f"{GITHUB_AUTHORIZE_URL}?{query}", status.HTTP_302_FOUND)


@router.get("/auth/callback", include_in_schema=False)
def callback(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    github: Annotated[GitHubClient, Depends(get_github_client)],
    db: Annotated[Session, Depends(get_session)],
    code: str | None = None,
    state: str | None = None,
) -> RedirectResponse:
    expected = request.session.pop("oauth_state", None)
    target = _safe_next(request.session.pop("next", None))
    if not code or not state or not expected or not secrets.compare_digest(state, expected):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid or expired sign-in attempt")
    try:
        github_user = github.get_user(github.exchange_code(code, _callback_url(settings)))
    except (GitHubError, httpx.HTTPError) as error:
        logger.warning("GitHub sign-in failed: %s", error)
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "GitHub sign-in failed") from None
    if github_user.id not in settings.allowed_github_ids:
        logger.warning("refused sign-in of GitHub user %s (%s)", github_user.login, github_user.id)
        raise HTTPException(status.HTTP_403_FORBIDDEN, "this GitHub account is not allowed")
    user = ensure_user(db, github_id=github_user.id, github_login=github_user.login)
    db.commit()
    _sign_in(request, user)
    return RedirectResponse(target, status.HTTP_302_FOUND)


def local_login(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    db: Annotated[Session, Depends(get_session)],
) -> dict[str, str]:
    """Signs in as the first allowed account without GitHub: local and tests only."""
    if not settings.is_local:  # pragma: no cover - the route is not even mounted then
        raise HTTPException(status.HTTP_404_NOT_FOUND)
    user = ensure_user(db, github_id=settings.allowed_github_ids[0], github_login="local-user")
    db.commit()
    _sign_in(request, user)
    return {"csrf_token": request.session["csrf"]}


def check_csrf(request: Request) -> None:
    if request.method in SAFE_METHODS:
        return
    expected = request.session.get("csrf")
    sent = request.headers.get(CSRF_HEADER)
    if not expected or not sent or not secrets.compare_digest(sent, expected):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "missing or invalid CSRF token")


def current_user(request: Request, db: Annotated[Session, Depends(get_session)]) -> User:
    user_id = request.session.get("user_id")
    user = db.get(User, user_id) if user_id else None
    if user is None:
        request.session.clear()
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "sign in first")
    return user


def _bearer(request: Request) -> str | None:
    header = request.headers.get("Authorization", "")
    scheme, _, value = header.partition(" ")
    return value.strip() if scheme.lower() == "bearer" and value.strip() else None


def current_actor(request: Request, db: Annotated[Session, Depends(get_session)]) -> Actor:
    """Dependency of every API route: a personal API token (API-02), or else a
    signed-in web session, CSRF-checked."""
    secret = _bearer(request)
    if secret is not None:
        token = tokens.authenticate(db, secret)
        if token is None:
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "invalid, expired or revoked API token",
                headers={"WWW-Authenticate": "Bearer"},
            )
        if request.method not in SAFE_METHODS and not token.can_write:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "this API token is read-only")
        # The praxito command names itself, for the activity log only.
        origin: Origin = "cli" if request.headers.get(CLIENT_HEADER) == "cli" else "api"
        return Actor(user_id=token.owner_id, origin=origin, client=token.name)
    user = current_user(request, db)
    check_csrf(request)
    return Actor(user_id=user.id, origin="web")


def web_actor(actor: Annotated[Actor, Depends(current_actor)]) -> Actor:
    """For routes that an API token may not use, such as managing tokens."""
    if actor.origin != "web":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "sign in to the web app for this")
    return actor


@router.post("/auth/logout", include_in_schema=False, dependencies=[Depends(check_csrf)])
def logout(request: Request) -> dict[str, bool]:
    request.session.clear()
    return {"signed_out": True}


class MeOut(BaseModel):
    id: str
    github_login: str
    timezone: str
    language: str
    csrf_token: str
    attachment_max_mb: int
    auto_reminder_minutes: int | None = Field(
        description="Automatic reminder before every task with a time; null: none"
    )
    reminder_email: str = Field(description="never, fallback or always")


@router.get("/api/v1/me")
def me(request: Request, user: Annotated[User, Depends(current_user)]) -> MeOut:
    """The signed-in user, with the CSRF token the web app sends back on writes."""
    return MeOut(
        id=user.id,
        github_login=user.github_login,
        timezone=user.settings.timezone,
        language=user.settings.language,
        csrf_token=request.session["csrf"],
        attachment_max_mb=get_settings().attachment_max_mb,
        auto_reminder_minutes=user.settings.auto_reminder_minutes,
        reminder_email=user.settings.reminder_email,
    )


def install_auth(app: FastAPI, settings: Settings) -> str:
    """Mounts the sign-in routes and sessions; returns the signing key."""
    key = signing_key(settings)
    app.include_router(router)
    if settings.is_local:
        app.add_api_route(
            "/auth/test-login", local_login, methods=["POST"], include_in_schema=False
        )
    install_sessions(app, settings, key)
    return key
