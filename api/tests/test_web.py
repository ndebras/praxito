from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from praxis.main import create_app


@pytest.fixture
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    (tmp_path / "index.html").write_text("<html>index</html>")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("console.log('app')")
    (tmp_path / "sw.js").write_text("// worker")
    (tmp_path.parent / "secret.txt").write_text("outside")
    monkeypatch.setenv("PRAXIS_WEB_DIR", str(tmp_path))
    return TestClient(create_app())


def test_serves_static_files(client: TestClient) -> None:
    response = client.get("/assets/app.js")
    assert response.status_code == 200
    assert "console.log" in response.text
    assert response.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_unhashed_files_are_checked_each_time(client: TestClient) -> None:
    assert client.get("/sw.js").headers["cache-control"] == "no-cache"


def test_unknown_paths_fall_back_to_index(client: TestClient) -> None:
    response = client.get("/today")
    assert response.status_code == 200
    assert response.text == "<html>index</html>"
    assert response.headers["cache-control"] == "no-cache"


def test_root_serves_index(client: TestClient) -> None:
    assert client.get("/").text == "<html>index</html>"


def test_cannot_escape_web_dir(client: TestClient) -> None:
    response = client.get("/..%2Fsecret.txt")
    assert response.text == "<html>index</html>"


def test_health_is_not_shadowed_and_has_security_headers(client: TestClient) -> None:
    response = client.get("/health")
    assert response.json()["status"] == "ok"
    assert response.headers["x-frame-options"] == "DENY"
