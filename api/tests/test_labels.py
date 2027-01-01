"""Labels whose name is not plain ASCII."""

from fastapi.testclient import TestClient


def test_a_label_with_an_accent_is_used_again(client: TestClient) -> None:
    for content in ("One", "Two"):
        created = client.post("/api/v1/tasks", json={"content": content, "labels": ["Été"]})
        assert created.status_code == 201
    assert client.post("/api/v1/quick-add", json={"text": "Three @été"}).json()["labels"] == ["Été"]
    found = client.get("/api/v1/views/filter", params={"query": "@été"}).json()
    assert len(found[0]["tasks"]) == 3
