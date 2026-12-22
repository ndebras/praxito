from collections.abc import Callable
from urllib.parse import parse_qs, quote, urlparse

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from praxis.auth import GitHubClient, GitHubError, get_github_client
from praxis.main import create_app
from praxis.settings import Settings, get_settings

OWNER = 4242


def github_transport(user_id: int = OWNER, *, token_ok: bool = True) -> httpx.MockTransport:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/login/oauth/access_token":
            form = parse_qs(request.content.decode())
            assert form["code"] == ["the-code"]
            assert form["redirect_uri"] == ["http://localhost:8000/auth/callback"]
            if not token_ok:
                return httpx.Response(200, json={"error": "bad_verification_code"})
            return httpx.Response(200, json={"access_token": "gho_test"})
        if request.url.path == "/user":
            assert request.headers["authorization"] == "Bearer gho_test"
            return httpx.Response(200, json={"id": user_id, "login": "octocat"})
        return httpx.Response(404)  # pragma: no cover

    return httpx.MockTransport(handler)


@pytest.fixture
def make_client(database_url: str, monkeypatch: pytest.MonkeyPatch) -> Callable[..., TestClient]:
    def make(transport: httpx.MockTransport | None = None, **env: str) -> TestClient:
        monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
        monkeypatch.setenv("PRAXIS_GITHUB_CLIENT_ID", "client-id")
        monkeypatch.setenv("PRAXIS_GITHUB_CLIENT_SECRET", "client-secret")
        monkeypatch.setenv("PRAXIS_ALLOWED_GITHUB_IDS", f"[{OWNER}]")
        for key, value in env.items():
            monkeypatch.setenv(f"PRAXIS_{key.upper()}", value)
        app: FastAPI = create_app()
        github = GitHubClient(get_settings(), transport=transport or github_transport())
        app.dependency_overrides[get_github_client] = lambda: github
        return TestClient(app)

    return make


def sign_in_with_github(client: TestClient, next_path: str = "/today") -> httpx.Response:
    response = client.get(f"/auth/login?next={next_path}", follow_redirects=False)
    assert response.status_code == 302
    location = urlparse(response.headers["location"])
    assert f"{location.scheme}://{location.netloc}{location.path}" == (
        "https://github.com/login/oauth/authorize"
    )
    query = parse_qs(location.query)
    assert query["client_id"] == ["client-id"]
    assert query["allow_signup"] == ["false"]
    return client.get(
        f"/auth/callback?code=the-code&state={query['state'][0]}", follow_redirects=False
    )


def test_github_sign_in(make_client: Callable[..., TestClient]) -> None:
    client = make_client()
    assert client.get("/api/v1/me").status_code == 401

    response = sign_in_with_github(client)
    assert response.status_code == 302
    assert response.headers["location"] == "/today"
    cookie = response.headers["set-cookie"]
    assert "httponly" in cookie.lower() and "samesite=lax" in cookie.lower()

    me = client.get("/api/v1/me").json()
    assert me["github_login"] == "octocat"
    assert me["timezone"] == "Europe/Brussels"
    assert me["csrf_token"]


def test_other_accounts_are_refused(make_client: Callable[..., TestClient]) -> None:
    client = make_client(github_transport(user_id=42))
    response = sign_in_with_github(client)
    assert response.status_code == 403
    assert client.get("/api/v1/me").status_code == 401


def test_state_is_checked(make_client: Callable[..., TestClient]) -> None:
    client = make_client()
    client.get("/auth/login", follow_redirects=False)
    assert client.get("/auth/callback?code=the-code&state=forged").status_code == 400
    # The state is single-use.
    assert client.get("/auth/callback?code=the-code&state=forged").status_code == 400
    assert client.get("/auth/callback").status_code == 400


def test_github_failure(make_client: Callable[..., TestClient]) -> None:
    client = make_client(github_transport(token_ok=False))
    assert sign_in_with_github(client).status_code == 502


@pytest.mark.parametrize("target", ["https://evil.example", "//evil.example", "/\\evil", ""])
def test_no_open_redirect(make_client: Callable[..., TestClient], target: str) -> None:
    client = make_client()
    response = sign_in_with_github(client, next_path=target)
    assert response.headers["location"] == "/"


def test_csrf_and_logout(make_client: Callable[..., TestClient]) -> None:
    client = make_client()
    token = client.post("/auth/test-login").json()["csrf_token"]
    assert client.post("/auth/logout").status_code == 403
    assert client.post("/auth/logout", headers={"X-CSRF-Token": "wrong"}).status_code == 403
    assert client.post("/auth/logout", headers={"X-CSRF-Token": token}).status_code == 200
    assert client.get("/api/v1/me").status_code == 401


def test_session_of_a_deleted_user(make_client: Callable[..., TestClient]) -> None:
    from sqlalchemy import text

    from praxis.db import get_engine

    client = make_client()
    client.post("/auth/test-login")
    with get_engine().begin() as connection:
        connection.execute(text("DELETE FROM users"))
    assert client.get("/api/v1/me").status_code == 401


def test_sign_in_disabled_without_github_app(
    database_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    client = TestClient(create_app())
    assert client.get("/auth/login").status_code == 503
    with pytest.raises(GitHubError):
        GitHubClient(Settings())


def test_test_login_only_exists_locally(database_url: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "dev")
    monkeypatch.setenv("PRAXIS_BASE_URL", "https://tasks.example.com")
    monkeypatch.setenv("PRAXIS_SESSION_SECRET", "s" * 48)
    client = TestClient(create_app())
    assert client.post("/auth/test-login").status_code in (404, 405)


def test_settings_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("PRAXIS_ENVIRONMENT", raising=False)
    assert Settings().base_url == "http://localhost:8000"
    assert Settings().vapid_subject == "http://localhost:8000"
    for environment in ("dev", "prod"):
        monkeypatch.setenv("PRAXIS_ENVIRONMENT", environment)
        assert Settings().base_url == ""
        with pytest.raises(RuntimeError, match="PRAXIS_BASE_URL is required"):
            create_app()
    monkeypatch.setenv("PRAXIS_BASE_URL", "https://example.test")
    assert Settings().base_url == "https://example.test"
    assert Settings().allowed_github_ids == []  # nobody signs in until it is set
    assert Settings().vapid_subject == "https://example.test"
    assert not Settings().is_local
    monkeypatch.setenv("PRAXIS_VAPID_SUBJECT", "mailto:me@example.test")
    assert Settings().vapid_subject == "mailto:me@example.test"
    monkeypatch.setenv("PRAXIS_ALLOWED_GITHUB_IDS", "[1, 2]")
    assert Settings().allowed_github_ids == [1, 2]


def test_a_shared_page_is_kept_unless_too_long(make_client: Callable[..., TestClient]) -> None:
    client = make_client()
    shared = "/add?title=News&url=https%3A%2F%2Fexample.org%2Fa"
    response = sign_in_with_github(client, quote(shared, safe=""))
    assert response.headers["location"] == shared
    # Too long for the session cookie, which the browser would drop.
    response = sign_in_with_github(client, quote("/add?text=" + "a" * 5000, safe=""))
    assert response.headers["location"] == "/"
