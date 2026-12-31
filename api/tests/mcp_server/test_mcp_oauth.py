import asyncio
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from mcp.server.auth.provider import IdentityAssertionParams, TokenError
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.mcp import oauth
from praxis.models import OAuthToken

from .conftest import BASE, REDIRECT, RESOURCE, McpClient, query


def test_metadata(app_client: TestClient) -> None:
    resource = app_client.get("/.well-known/oauth-protected-resource/mcp").json()
    assert resource["resource"] == RESOURCE
    assert resource["authorization_servers"] == [BASE]
    server = app_client.get("/.well-known/oauth-authorization-server").json()
    assert server["registration_endpoint"] == f"{BASE}/register"
    assert server["revocation_endpoint"] == f"{BASE}/revoke"
    assert server["code_challenge_methods_supported"] == ["S256"]
    assert server["scopes_supported"] == oauth.SCOPES


def test_mcp_needs_a_token(app_client: TestClient) -> None:
    response = McpClient(app_client).rpc("tools/list", token="not-a-token")  # noqa: S106
    assert response.status_code == 401
    anonymous = app_client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert anonymous.status_code == 401
    challenge = anonymous.headers["www-authenticate"]
    assert f'resource_metadata="{BASE}/.well-known/oauth-protected-resource/mcp"' in challenge


def test_full_flow_and_first_tool(mcp: McpClient, session: Session) -> None:
    listed = mcp.rpc("tools/list").json()["result"]["tools"]
    overview = next(tool for tool in listed if tool["name"] == "get_overview")
    assert overview["annotations"]["readOnlyHint"] is True
    result = mcp.call("get_overview")
    assert not result["error"]
    assert "task(s) for today" in result["summary"]
    assert result["data"]["inbox_count"] == 0
    assert result["data"]["projects"][0]["inbox"] is True
    rows = session.scalars(select(OAuthToken)).all()
    assert {row.kind for row in rows} == {"code", "access", "refresh"}
    # Only hashes are stored.
    assert all(row.token_hash != mcp.access_token for row in rows)


def test_overview_lists_tasks(mcp: McpClient) -> None:
    created = mcp.http.post(
        "/api/v1/tasks",
        json={
            "content": "Pay electricity bill",
            "due_date": "2020-01-01",
            "priority": 2,
            "labels": ["home"],
        },
        headers={"X-CSRF-Token": mcp.csrf},
    )
    assert created.status_code == 201, created.text
    data = mcp.call("get_overview")["data"]
    task = data["today_tasks"][0]
    assert task == {
        "id": task["id"],
        "ref": "T-1",
        "content": "Pay electricity bill",
        "project": "Inbox",
        "priority": "p2",
        "due": "2020-01-01",
        "labels": ["home"],
    }
    assert data["inbox_count"] == 1


def test_consent_needs_sign_in_and_can_be_denied(app_client: TestClient) -> None:
    client = McpClient(app_client)
    client.register()
    consent = client.authorize()
    response = app_client.get(consent, follow_redirects=False)
    assert response.status_code == 302
    assert response.headers["location"].startswith("/auth/login?next=/oauth/consent")
    client.sign_in()
    page = app_client.get(consent)
    assert page.status_code == 200
    assert "Allow claude.ai to use Praxito?" in page.text
    assert "claude.ai" in page.text and "local-user" in page.text
    denied = client.decide(consent, decision="deny")
    assert denied == {
        "error": "access_denied",
        "error_description": "the user denied access",
        "state": "the-state",
    }
    # Unticking every scope is a refusal too.
    assert client.decide(consent, scope=[])["error"] == "access_denied"


def test_consent_refuses_tampered_requests_and_bad_csrf(app_client: TestClient) -> None:
    client = McpClient(app_client)
    client.register()
    consent = client.authorize()
    client.sign_in()
    assert app_client.get("/oauth/consent?request=forged").status_code == 400
    forged = app_client.post(
        "/oauth/consent", data={"request": "forged", "csrf": client.csrf, "decision": "approve"}
    )
    assert forged.status_code == 400
    bad_csrf = app_client.post(
        "/oauth/consent",
        data={"request": query(consent)["request"], "csrf": "wrong", "decision": "approve"},
    )
    assert bad_csrf.status_code == 400


def test_other_resource_is_refused(app_client: TestClient) -> None:
    client = McpClient(app_client)
    client.register()
    location = client.authorize(resource="https://elsewhere.example/mcp")
    assert location.startswith(REDIRECT)
    assert query(location)["error"] == "invalid_target"


def test_code_is_single_use_and_checks_pkce(app_client: TestClient) -> None:
    client = McpClient(app_client)
    client.register()
    consent = client.authorize()
    client.sign_in()
    code = client.decide(consent)["code"]
    verifier = client.verifier
    client.verifier = "wrong-verifier-" + "x" * 40
    assert client.exchange(code).json()["error"] == "invalid_grant"
    client.verifier = verifier
    assert client.exchange(code).status_code == 200
    assert client.exchange(code).json()["error"] == "invalid_grant"


def test_scopes_limit_the_tools(app_client: TestClient) -> None:
    client = McpClient(app_client).connect(scopes=["tasks:write"])
    result = client.call("get_overview")
    assert result["error"]
    assert "tasks:read" in result["summary"]


def test_refresh_rotates_tokens(mcp: McpClient) -> None:
    old_access, old_refresh = mcp.access_token, mcp.refresh_token
    response = mcp.http.post(
        "/token",
        data={
            "grant_type": "refresh_token",
            "refresh_token": old_refresh,
            "client_id": mcp.client_id,
        },
    )
    assert response.status_code == 200, response.text
    mcp.access_token = response.json()["access_token"]
    assert not mcp.call("get_overview")["error"]
    assert mcp.rpc("tools/list", token=old_access).status_code == 401
    again = mcp.http.post(
        "/token",
        data={
            "grant_type": "refresh_token",
            "refresh_token": old_refresh,
            "client_id": mcp.client_id,
        },
    )
    assert again.json()["error"] == "invalid_grant"


def test_revocation_ends_the_grant(mcp: McpClient) -> None:
    response = mcp.http.post(
        "/revoke", data={"token": mcp.refresh_token, "client_id": mcp.client_id}
    )
    assert response.status_code == 200
    assert mcp.rpc("tools/list").status_code == 401


def test_connections_are_listed_and_revoked(
    mcp: McpClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    http = mcp.http
    reader = McpClient(http)
    reader.connect(scopes=["tasks:read"])
    headers = {"X-CSRF-Token": reader.csrf}
    # A renewed access stays one connection, with the date it was first allowed.
    before = {c["id"]: c for c in http.get("/api/v1/connections").json()}
    assert len(before) == 2
    renewed = http.post(
        "/token",
        data={
            "grant_type": "refresh_token",
            "refresh_token": mcp.refresh_token,
            "client_id": mcp.client_id,
        },
    ).json()
    first, second = http.get("/api/v1/connections").json()
    assert first["client"] == "claude.ai" and first["scopes"] == oauth.SCOPES
    assert first["site"] == "claude.ai"
    assert first["created_at"] == before[first["id"]]["created_at"]
    assert first["renewed_at"] > before[first["id"]]["renewed_at"]
    assert second["scopes"] == ["tasks:read"]

    # An API token cannot see nor end them.
    secret = http.post("/api/v1/tokens", json={"name": "Script"}, headers=headers).json()["token"]
    api = TestClient(http.app, base_url=BASE)
    bearer = {"Authorization": f"Bearer {secret}"}
    assert api.get("/api/v1/connections", headers=bearer).status_code == 403

    path = f"/api/v1/connections/{first['id']}"
    assert http.delete(path, headers=headers).status_code == 204
    assert mcp.rpc("tools/list", token=renewed["access_token"]).status_code == 401
    assert reader.rpc("tools/list").status_code == 200
    assert [c["id"] for c in http.get("/api/v1/connections").json()] == [second["id"]]
    assert http.delete(path, headers=headers).status_code == 404

    # Unused for a month, an access is over.
    later = utcnow() + timedelta(days=31)
    monkeypatch.setattr(oauth, "utcnow", lambda: later)
    assert http.get("/api/v1/connections").json() == []


def test_expired_access_token(mcp: McpClient, monkeypatch: pytest.MonkeyPatch) -> None:
    later = utcnow() + timedelta(hours=2)
    monkeypatch.setattr(oauth, "utcnow", lambda: later)
    assert mcp.rpc("tools/list").status_code == 401


def test_provider_edge_cases(app_client: TestClient) -> None:
    provider: oauth.PraxisOAuthProvider = app_client.app.state.mcp_oauth  # type: ignore[attr-defined]
    assert asyncio.run(provider.get_client("unknown")) is None
    assert asyncio.run(provider.load_access_token("unknown")) is None
    assert provider.read_consent_request("forged") is None
    assert oauth.client_name("unknown") is None
    client = asyncio.run(provider.get_client(McpClient(app_client).register()))
    assert client is not None
    with pytest.raises(TokenError):
        asyncio.run(
            provider.exchange_identity_assertion(client, IdentityAssertionParams(assertion="x"))
        )
