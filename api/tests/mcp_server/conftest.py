"""An MCP client for the tests: registers, goes through consent and calls tools."""

import base64
import hashlib
import json
import secrets
from collections.abc import Iterator
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi.testclient import TestClient

from praxis.main import create_app

BASE = "http://localhost:8000"
RESOURCE = f"{BASE}/mcp"
REDIRECT = "https://claude.ai/api/mcp/auth_callback"
PROTOCOL = "2025-06-18"


@pytest.fixture
def app_client(database_url: str, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    with TestClient(create_app(), base_url=BASE) as client:
        yield client


def query(url: str) -> dict[str, str]:
    return {key: values[0] for key, values in parse_qs(urlparse(url).query).items()}


class McpClient:
    def __init__(self, http: TestClient):
        self.http = http
        self.verifier = secrets.token_urlsafe(48)
        self.client_id = ""
        self.csrf = ""
        self.access_token = ""
        self.refresh_token = ""
        self.ids = 0

    def register(self, name: str = "claude.ai") -> str:
        response = self.http.post(
            "/register",
            json={
                "client_name": name,
                "redirect_uris": [REDIRECT],
                "token_endpoint_auth_method": "none",
            },
        )
        assert response.status_code == 201, response.text
        self.client_id = response.json()["client_id"]
        return self.client_id

    def authorize(self, **extra: str) -> str:
        """Starts the flow; returns the consent page URL."""
        digest = hashlib.sha256(self.verifier.encode()).digest()
        params = {
            "response_type": "code",
            "client_id": self.client_id,
            "redirect_uri": REDIRECT,
            "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
            "code_challenge_method": "S256",
            "state": "the-state",
            "resource": RESOURCE,
            **extra,
        }
        response = self.http.get("/authorize", params=params, follow_redirects=False)
        assert response.status_code == 302, response.text
        location: str = response.headers["location"]
        return location

    def sign_in(self) -> None:
        self.csrf = self.http.post("/auth/test-login").json()["csrf_token"]

    def decide(self, consent_url: str, decision: str = "approve", **form: Any) -> dict[str, str]:
        data = {
            "request": query(consent_url)["request"],
            "csrf": self.csrf,
            "decision": decision,
            "scope": ["tasks:read", "tasks:write", "tasks:delete"],
            **form,
        }
        response = self.http.post("/oauth/consent", data=data, follow_redirects=False)
        assert response.status_code == 302, response.text
        assert response.headers["location"].startswith(REDIRECT)
        return query(response.headers["location"])

    def exchange(self, code: str) -> Any:
        return self.http.post(
            "/token",
            data={
                "grant_type": "authorization_code",
                "code": code,
                "client_id": self.client_id,
                "code_verifier": self.verifier,
                "redirect_uri": REDIRECT,
                "resource": RESOURCE,
            },
        )

    def connect(self, scopes: list[str] | None = None) -> "McpClient":
        """The whole flow, as claude.ai runs it."""
        self.register()
        consent = self.authorize()
        self.sign_in()
        form = {"scope": scopes} if scopes is not None else {}
        code = self.decide(consent, **form)["code"]
        tokens = self.exchange(code).json()
        self.access_token = tokens["access_token"]
        self.refresh_token = tokens["refresh_token"]
        return self

    def rpc(
        self, method: str, params: dict[str, Any] | None = None, token: str | None = None
    ) -> Any:
        self.ids += 1
        return self.http.post(
            "/mcp",
            headers={
                "Authorization": f"Bearer {token or self.access_token}",
                "Accept": "application/json, text/event-stream",
                "MCP-Protocol-Version": PROTOCOL,
            },
            json={"jsonrpc": "2.0", "id": self.ids, "method": method, "params": params or {}},
        )

    def call(self, tool: str, **arguments: Any) -> dict[str, Any]:
        """Calls a tool; returns the summary, the JSON data and the error flag."""
        response = self.rpc("tools/call", {"name": tool, "arguments": arguments})
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        texts = [block["text"] for block in result["content"]]
        data = json.loads(texts[1]) if len(texts) > 1 else None
        return {"summary": texts[0], "data": data, "error": result["isError"]}


@pytest.fixture
def mcp(app_client: TestClient) -> McpClient:
    return McpClient(app_client).connect()
