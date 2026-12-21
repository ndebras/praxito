from fastapi.testclient import TestClient

from praxis.main import create_app


def test_health_reports_environment_and_version(monkeypatch) -> None:  # type: ignore[no-untyped-def]
    monkeypatch.setenv("PRAXIS_ENVIRONMENT", "test")
    monkeypatch.setenv("PRAXIS_VERSION", "abc123")
    client = TestClient(create_app())

    response = client.get("/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok", "environment": "test", "version": "abc123"}
