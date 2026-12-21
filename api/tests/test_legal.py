from fastapi.testclient import TestClient

from praxis.main import create_app


def test_privacy_and_terms_are_public() -> None:
    client = TestClient(create_app())
    privacy = client.get("/privacy")
    assert privacy.status_code == 200
    assert "drive.file" in privacy.text
    assert "Limited Use" in privacy.text
    terms = client.get("/terms")
    assert terms.status_code == 200
    assert "/privacy" in terms.text
