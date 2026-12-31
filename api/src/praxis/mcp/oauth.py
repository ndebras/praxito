"""OAuth 2.1 authorization server of the MCP endpoint (MCP-11, MCP-12).

The MCP SDK serves the protocol endpoints (RFC 8414 metadata, dynamic client
registration, /authorize, /token, /revoke) and calls this provider for storage and
decisions. Identity is delegated to GitHub: /authorize sends the browser to a
consent page that needs a Praxito session, so an unknown visitor first signs in
with GitHub and only the allowed account can approve a client.

Codes and tokens are random 256-bit strings stored as SHA-256 hashes. Everything
issued from one approval shares a grant id, and revoking any token revokes the
whole grant. Refresh tokens rotate at each use.
"""

import hashlib
import secrets
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import urlsplit

from itsdangerous import BadSignature, URLSafeTimedSerializer
from mcp.server.auth.provider import (
    AccessToken,
    AuthorizationCode,
    AuthorizationParams,
    AuthorizeError,
    IdentityAssertionParams,
    RefreshToken,
    TokenError,
)
from mcp.shared.auth import OAuthClientInformationFull, OAuthToken
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from praxis.db import get_session_factory, new_id, utcnow
from praxis.models import OAuthClient
from praxis.models import OAuthToken as TokenRow

SCOPE_READ = "tasks:read"
SCOPE_WRITE = "tasks:write"
SCOPE_DELETE = "tasks:delete"
SCOPES = [SCOPE_READ, SCOPE_WRITE, SCOPE_DELETE]
SCOPE_LABELS = {
    SCOPE_READ: "Read your tasks, projects and labels",
    SCOPE_WRITE: "Create, edit, complete and move tasks, projects and labels",
    SCOPE_DELETE: "Delete tasks, projects and labels",
}

CODE_LIFETIME = timedelta(minutes=5)
ACCESS_LIFETIME = timedelta(hours=1)
REFRESH_LIFETIME = timedelta(days=30)
# How long the consent page accepts an authorization request.
CONSENT_MAX_AGE = 600
CONSENT_SALT = "praxis-mcp-consent"


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@contextmanager
def _db() -> Iterator[Session]:
    with get_session_factory()() as session:
        yield session
        session.commit()


def consent_serializer(key: str) -> URLSafeTimedSerializer:
    return URLSafeTimedSerializer(key, salt=CONSENT_SALT)


def _live(session: Session, kind: str, token: str, client_id: str | None) -> TokenRow | None:
    row = session.scalars(
        select(TokenRow).where(TokenRow.token_hash == token_hash(token), TokenRow.kind == kind)
    ).one_or_none()
    if row is None or row.revoked_at is not None or row.expires_at <= utcnow():
        return None
    if client_id is not None and row.client_id != client_id:
        return None
    return row


def _issue(
    session: Session,
    kind: str,
    *,
    grant_id: str,
    owner_id: str,
    client_id: str,
    scopes: list[str],
    resource: str | None,
    lifetime: timedelta,
    **extra: Any,
) -> tuple[str, TokenRow]:
    token = secrets.token_urlsafe(32)
    row = TokenRow(
        token_hash=token_hash(token),
        kind=kind,
        grant_id=grant_id,
        owner_id=owner_id,
        client_id=client_id,
        scopes=" ".join(scopes),
        resource=resource,
        expires_at=utcnow() + lifetime,
        **extra,
    )
    session.add(row)
    return token, row


def revoke_grant(session: Session, grant_id: str, now: datetime | None = None) -> None:
    session.execute(
        update(TokenRow)
        .where(TokenRow.grant_id == grant_id, TokenRow.revoked_at.is_(None))
        .values(revoked_at=now or utcnow())
    )


@dataclass(frozen=True)
class Grant:
    """The access a user gave to a client on the consent page, still in force."""

    id: str
    client: str
    # Where the approval was sent back to: tells apart clients of the same name.
    site: str | None
    scopes: list[str]
    created_at: datetime
    # Tokens last an hour: a client in use renews them, so this is right to the hour.
    renewed_at: datetime


def _site(info: dict[str, Any]) -> str | None:
    uris = info.get("redirect_uris") or [""]
    return urlsplit(str(uris[0])).hostname


def list_grants(session: Session, owner_id: str) -> list[Grant]:
    """The live grants of a user, the last used first. One whose client has not come back
    for the life of a refresh token is over, and left out."""
    began = (
        select(TokenRow.grant_id, func.min(TokenRow.created_at).label("at"))
        .where(TokenRow.owner_id == owner_id)
        .group_by(TokenRow.grant_id)
        .subquery()
    )
    rows = session.execute(
        select(TokenRow, OAuthClient.client_name, OAuthClient.info, began.c.at)
        .join(OAuthClient, OAuthClient.client_id == TokenRow.client_id)
        .join(began, began.c.grant_id == TokenRow.grant_id)
        .where(
            TokenRow.owner_id == owner_id,
            TokenRow.kind == "refresh",
            TokenRow.revoked_at.is_(None),
            TokenRow.expires_at > utcnow(),
        )
        .order_by(TokenRow.created_at.desc(), TokenRow.id.desc())
    )
    return [
        Grant(
            id=row.grant_id,
            client=name or row.client_id,
            site=_site(info),
            scopes=row.scopes.split(),
            created_at=at,
            renewed_at=row.created_at,
        )
        for row, name, info, at in rows
    ]


def issue_code(
    *,
    owner_id: str,
    client_id: str,
    scopes: list[str],
    code_challenge: str,
    redirect_uri: str,
    redirect_uri_provided_explicitly: bool,
    resource: str | None,
) -> str:
    """Called by the consent page once the user approves the client."""
    with _db() as session:
        code, _ = _issue(
            session,
            "code",
            grant_id=new_id(),
            owner_id=owner_id,
            client_id=client_id,
            scopes=scopes,
            resource=resource,
            lifetime=CODE_LIFETIME,
            code_challenge=code_challenge,
            redirect_uri=redirect_uri,
            redirect_uri_provided_explicitly=redirect_uri_provided_explicitly,
        )
    return code


def client_name(client_id: str) -> str | None:
    with _db() as session:
        client = session.get(OAuthClient, client_id)
        return client.client_name if client else None


class PraxisRefreshToken(RefreshToken):
    grant_id: str


class PraxisAccessToken(AccessToken):
    grant_id: str


class PraxisOAuthProvider:
    """Storage and decisions for the SDK's OAuth endpoints (OAuthAuthorizationServerProvider)."""

    def __init__(self, base_url: str, signing_key: str):
        self.base_url = base_url.rstrip("/")
        self.resource = f"{self.base_url}/mcp"
        self.serializer = consent_serializer(signing_key)

    async def get_client(self, client_id: str) -> OAuthClientInformationFull | None:
        with _db() as session:
            row = session.get(OAuthClient, client_id)
            return OAuthClientInformationFull.model_validate(row.info) if row else None

    async def register_client(self, client_info: OAuthClientInformationFull) -> None:
        # Any registered client may ask for every scope; the user picks at consent.
        client_info.scope = " ".join(SCOPES)
        with _db() as session:
            session.add(
                OAuthClient(
                    client_id=client_info.client_id,
                    client_name=(client_info.client_name or "")[:200] or None,
                    info=client_info.model_dump(mode="json", exclude_none=True),
                )
            )

    def _check_resource(self, resource: str | None) -> None:
        if resource is not None and resource.rstrip("/") != self.resource:
            raise AuthorizeError(
                "invalid_target", f"this server only issues tokens for {self.resource}"
            )

    async def authorize(
        self, client: OAuthClientInformationFull, params: AuthorizationParams
    ) -> str:
        """Sends the browser to the consent page, with the request signed in the URL."""
        self._check_resource(params.resource)
        payload = {
            "client_id": client.client_id,
            "scopes": params.scopes or SCOPES,
            "state": params.state,
            "code_challenge": params.code_challenge,
            "redirect_uri": str(params.redirect_uri),
            "redirect_uri_provided_explicitly": params.redirect_uri_provided_explicitly,
            "resource": self.resource,
        }
        return f"{self.base_url}/oauth/consent?request={self.serializer.dumps(payload)}"

    def read_consent_request(self, signed: str) -> dict[str, Any] | None:
        try:
            payload: dict[str, Any] = self.serializer.loads(signed, max_age=CONSENT_MAX_AGE)
        except BadSignature:
            return None
        return payload

    async def load_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: str
    ) -> AuthorizationCode | None:
        with _db() as session:
            row = _live(session, "code", authorization_code, client.client_id)
            if row is None or row.code_challenge is None or row.redirect_uri is None:
                return None
            return AuthorizationCode(
                code=authorization_code,
                scopes=row.scopes.split(),
                expires_at=row.expires_at.timestamp(),
                client_id=row.client_id,
                code_challenge=row.code_challenge,
                redirect_uri=row.redirect_uri,  # type: ignore[arg-type]
                redirect_uri_provided_explicitly=row.redirect_uri_provided_explicitly,
                resource=row.resource,
                subject=row.owner_id,
            )

    def _token_pair(
        self, session: Session, *, grant_id: str, owner_id: str, client_id: str, scopes: list[str]
    ) -> OAuthToken:
        common: dict[str, Any] = {
            "grant_id": grant_id,
            "owner_id": owner_id,
            "client_id": client_id,
            "scopes": scopes,
            "resource": self.resource,
        }
        access, _ = _issue(session, "access", lifetime=ACCESS_LIFETIME, **common)
        refresh, _ = _issue(session, "refresh", lifetime=REFRESH_LIFETIME, **common)
        return OAuthToken(
            access_token=access,
            token_type="Bearer",  # noqa: S106 (a token type, not a secret)
            expires_in=int(ACCESS_LIFETIME.total_seconds()),
            scope=" ".join(scopes),
            refresh_token=refresh,
        )

    async def exchange_authorization_code(
        self, client: OAuthClientInformationFull, authorization_code: AuthorizationCode
    ) -> OAuthToken:
        with _db() as session:
            row = _live(session, "code", authorization_code.code, client.client_id)
            if row is None:
                raise TokenError("invalid_grant", "authorization code already used or expired")
            row.revoked_at = utcnow()
            return self._token_pair(
                session,
                grant_id=row.grant_id,
                owner_id=row.owner_id,
                client_id=row.client_id,
                scopes=row.scopes.split(),
            )

    async def load_refresh_token(
        self, client: OAuthClientInformationFull, refresh_token: str
    ) -> PraxisRefreshToken | None:
        with _db() as session:
            row = _live(session, "refresh", refresh_token, client.client_id)
            if row is None:
                return None
            return PraxisRefreshToken(
                token=refresh_token,
                client_id=row.client_id,
                scopes=row.scopes.split(),
                expires_at=int(row.expires_at.timestamp()),
                resource=row.resource,
                subject=row.owner_id,
                grant_id=row.grant_id,
            )

    async def exchange_refresh_token(
        self,
        client: OAuthClientInformationFull,
        refresh_token: PraxisRefreshToken,
        scopes: list[str],
    ) -> OAuthToken:
        """Rotates: the old refresh token and the grant's access tokens stop working."""
        with _db() as session:
            row = _live(session, "refresh", refresh_token.token, client.client_id)
            if row is None or refresh_token.subject is None:
                raise TokenError("invalid_grant", "refresh token already used or expired")
            revoke_grant(session, row.grant_id)
            return self._token_pair(
                session,
                grant_id=row.grant_id,
                owner_id=refresh_token.subject,
                client_id=row.client_id,
                scopes=scopes or row.scopes.split(),
            )

    async def load_access_token(self, token: str) -> PraxisAccessToken | None:
        with _db() as session:
            row = _live(session, "access", token, None)
            if row is None:
                return None
            return PraxisAccessToken(
                token=token,
                client_id=row.client_id,
                scopes=row.scopes.split(),
                expires_at=int(row.expires_at.timestamp()),
                resource=row.resource,
                subject=row.owner_id,
                grant_id=row.grant_id,
            )

    async def revoke_token(self, token: PraxisAccessToken | PraxisRefreshToken) -> None:
        with _db() as session:
            revoke_grant(session, token.grant_id)

    async def exchange_identity_assertion(
        self, client: OAuthClientInformationFull, params: IdentityAssertionParams
    ) -> OAuthToken:
        """Enterprise identity assertions (SEP-990) are not offered."""
        raise TokenError("unsupported_grant_type", "only the authorization code flow is offered")
