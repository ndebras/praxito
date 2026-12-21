"""Consent page of the MCP authorization flow.

/authorize (served by the SDK) redirects here with the request signed in the URL.
Without a Praxito session the browser signs in with GitHub first and comes back. The
page names the client, where it will send the code and the access it asks for; the
user approves (possibly with fewer scopes) or denies.
"""

import secrets
from html import escape
from typing import Annotated
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, Form, Query, Request, status
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from mcp.server.auth.provider import construct_redirect_uri
from sqlalchemy.orm import Session

from praxis.db import get_session
from praxis.mcp import oauth
from praxis.models import User

router = APIRouter(include_in_schema=False)

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Allow access to Praxito</title>
<style>
body {{ font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem;
  line-height: 1.5; color-scheme: light dark; }}
.where {{ font-family: monospace; word-break: break-all; }}
label {{ display: block; margin: .4rem 0; }}
button {{ font: inherit; padding: .5rem 1.2rem; margin-right: .5rem; }}
</style></head><body>
<h1>Allow {client} to use Praxito?</h1>
<p>Signed in as <strong>{login}</strong>. After approval, {client} is sent back to
<span class="where">{host}</span>.</p>
<form method="post" action="/oauth/consent">
<input type="hidden" name="request" value="{request}">
<input type="hidden" name="csrf" value="{csrf}">
<fieldset><legend>Access asked</legend>{scopes}</fieldset>
<p><button type="submit" name="decision" value="approve">Allow</button>
<button type="submit" name="decision" value="deny">Deny</button></p>
</form>
<p>You can revoke this access at any time: the client's tokens stop working at once.</p>
</body></html>
"""


def _provider(request: Request) -> oauth.PraxisOAuthProvider:
    provider: oauth.PraxisOAuthProvider = request.app.state.mcp_oauth
    return provider


def _signed_in(request: Request, db: Session) -> User | None:
    user_id = request.session.get("user_id")
    return db.get(User, user_id) if user_id else None


def _bad_request(message: str) -> HTMLResponse:
    return HTMLResponse(
        f"<!doctype html><title>Praxito</title><p>{escape(message)}</p>",
        status.HTTP_400_BAD_REQUEST,
    )


@router.get("/oauth/consent")
def consent_page(
    request: Request,
    db: Annotated[Session, Depends(get_session)],
    signed: Annotated[str, Query(alias="request")] = "",
) -> Response:
    found = _provider(request).read_consent_request(signed)
    if found is None:
        return _bad_request("This authorization request is invalid or expired: start again.")
    user = _signed_in(request, db)
    if user is None:
        back = f"/oauth/consent?request={signed}"
        return RedirectResponse(f"/auth/login?next={quote(back)}", status.HTTP_302_FOUND)
    name = oauth.client_name(found["client_id"]) or found["client_id"]
    scopes = "".join(
        f'<label><input type="checkbox" name="scope" value="{escape(scope)}" checked> '
        f"{escape(oauth.SCOPE_LABELS.get(scope, scope))}</label>"
        for scope in found["scopes"]
        if scope in oauth.SCOPES
    )
    page = PAGE.format(
        client=escape(name),
        login=escape(user.github_login),
        host=escape(urlparse(found["redirect_uri"]).netloc or found["redirect_uri"]),
        request=escape(signed),
        csrf=escape(request.session["csrf"]),
        scopes=scopes,
    )
    return HTMLResponse(page, headers={"Cache-Control": "no-store"})


@router.post("/oauth/consent")
def consent_decision(
    request: Request,
    db: Annotated[Session, Depends(get_session)],
    signed: Annotated[str, Form(alias="request")],
    csrf: Annotated[str, Form()],
    decision: Annotated[str, Form()],
    scope: Annotated[list[str] | None, Form()] = None,
) -> Response:
    found = _provider(request).read_consent_request(signed)
    if found is None:
        return _bad_request("This authorization request is invalid or expired: start again.")
    user = _signed_in(request, db)
    expected = request.session.get("csrf")
    if user is None or not expected or not secrets.compare_digest(csrf, expected):
        return _bad_request("Your session has changed: start again.")
    granted = [s for s in found["scopes"] if s in (scope or [])]
    if decision != "approve" or not granted:
        target = construct_redirect_uri(
            found["redirect_uri"],
            error="access_denied",
            error_description="the user denied access",
            state=found["state"],
        )
        return RedirectResponse(target, status.HTTP_302_FOUND)
    code = oauth.issue_code(
        owner_id=user.id,
        client_id=found["client_id"],
        scopes=granted,
        code_challenge=found["code_challenge"],
        redirect_uri=found["redirect_uri"],
        redirect_uri_provided_explicitly=found["redirect_uri_provided_explicitly"],
        resource=found["resource"],
    )
    target = construct_redirect_uri(found["redirect_uri"], code=code, state=found["state"])
    return RedirectResponse(target, status.HTTP_302_FOUND)
