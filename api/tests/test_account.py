import csv
import io
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from praxis.db import utcnow
from praxis.domain import sync, tokens
from praxis.domain.actor import Actor
from praxis.domain.users import ensure_user


def new_token(client: TestClient, **body: object) -> dict[str, object]:
    response = client.post("/api/v1/tokens", json={"name": "Script", **body})
    assert response.status_code == 201, response.text
    result: dict[str, object] = response.json()
    return result


def bearer(token: object) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def test_api_tokens(client: TestClient) -> None:
    created = new_token(client)
    secret = str(created["token"])
    assert secret.startswith("praxis_") and created["prefix"] == secret[:11]
    listed = client.get("/api/v1/tokens").json()
    assert [t["name"] for t in listed] == ["Script"] and "token" not in listed[0]

    # A token works without cookies nor CSRF, and its changes name it in the log.
    api = TestClient(client.app)
    task = api.post("/api/v1/tasks", json={"content": "From a script"}, headers=bearer(secret))
    assert task.status_code == 201, task.text
    [event] = api.get("/api/v1/activity", headers=bearer(secret)).json()
    assert (event["origin"], event["client"]) == ("api", "Script")
    assert client.get("/api/v1/tokens").json()[0]["last_used_at"] is not None
    # It cannot manage tokens.
    refused = api.post("/api/v1/tokens", json={"name": "More"}, headers=bearer(secret))
    assert refused.status_code == 403

    read_only = str(new_token(client, name="Reader", can_write=False)["token"])
    assert api.get("/api/v1/projects", headers=bearer(read_only)).status_code == 200
    write = api.post("/api/v1/tasks", json={"content": "No"}, headers=bearer(read_only))
    assert (write.status_code, write.json()["detail"]) == (403, "this API token is read-only")

    assert client.delete(f"/api/v1/tokens/{created['id']}").status_code == 204
    gone = api.get("/api/v1/projects", headers=bearer(secret))
    assert gone.status_code == 401 and gone.headers["WWW-Authenticate"] == "Bearer"
    assert api.get("/api/v1/projects", headers=bearer("praxis_nope")).status_code == 401
    assert api.get("/api/v1/projects", headers=bearer("other")).status_code == 401
    assert client.delete(f"/api/v1/tokens/{created['id']}").status_code == 404
    assert client.post("/api/v1/tokens", json={"name": "x", "days": 0}).status_code == 422


def test_expired_tokens_stop_working(session: Session) -> None:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    actor = Actor(user_id=user.id, origin="web")
    token, secret = tokens.create_token(session, actor, "Short", days=1)
    assert tokens.authenticate(session, secret) is token
    used = token.last_used_at
    assert tokens.authenticate(session, secret, now=utcnow() + timedelta(minutes=1)) is token
    assert token.last_used_at == used  # not written again so soon
    assert tokens.authenticate(session, secret, now=utcnow() + timedelta(days=2)) is None


def test_sync(client: TestClient) -> None:
    first = client.get("/api/v1/sync").json()
    assert first["full"] and [p["name"] for p in first["projects"]] == ["Inbox"]
    keep = client.post("/api/v1/tasks", json={"content": "Keep"}).json()
    trash = client.post("/api/v1/tasks", json={"content": "Trash"}).json()
    label = client.post("/api/v1/labels", json={"name": "home"}).json()
    client.post("/api/v1/filters", json={"name": "Home", "query": "@home"})
    client.delete(f"/api/v1/tasks/{trash['id']}")
    client.delete(f"/api/v1/labels/{label['id']}")

    changed = client.get("/api/v1/sync", params={"since": first["cursor"]}).json()
    assert not changed["full"]
    assert [t["content"] for t in changed["tasks"]] == ["Keep"]
    assert [f["name"] for f in changed["filters"]] == ["Home"]
    assert sorted((d["type"], d["id"]) for d in changed["deleted"]) == sorted(
        [("task", trash["id"]), ("label", label["id"])]
    )
    again = client.get("/api/v1/sync", params={"since": changed["cursor"]}).json()
    assert {t["id"] for t in again["tasks"]} <= {keep["id"]}  # the overlap may repeat
    bad = client.get("/api/v1/sync", params={"since": "yesterday"})
    assert bad.status_code == 422 and bad.json()["error"]["field"] == "since"
    naive = client.get("/api/v1/sync", params={"since": "2027-01-01T10:00:00"})
    assert naive.status_code == 422


def test_sync_ignores_events_of_unknown_kinds(session: Session) -> None:
    user = ensure_user(session, github_id=4242, github_login="octocat")
    actor = Actor(user_id=user.id, origin="web")
    found = sync.changes(session, actor, (utcnow() - timedelta(days=1)).isoformat())
    assert found.tasks == [] and found.deleted == []


def test_export(client: TestClient) -> None:
    work = client.post("/api/v1/projects", json={"name": "Work"}).json()
    client.post(
        "/api/v1/tasks",
        json={
            "content": 'Café, "quoted"',
            "project_id": work["id"],
            "priority": 2,
            "due_date": "2027-01-06",
            "due_time": "09:30",
            "labels": ["office"],
        },
    )
    as_json = client.get("/api/v1/export")
    assert as_json.headers["content-disposition"].startswith('attachment; filename="praxis-')
    data = as_json.json()
    assert set(data) == {
        "exported_at",
        "projects",
        "sections",
        "labels",
        "filters",
        "tasks",
        "comments",
        "templates",
    }
    assert [t["content"] for t in data["tasks"]] == ['Café, "quoted"']

    as_csv = client.get("/api/v1/export", params={"format": "csv"})
    assert as_csv.headers["content-type"] == "text/csv; charset=utf-8"
    rows = list(csv.DictReader(io.StringIO(as_csv.text.removeprefix("\ufeff"))))
    assert len(rows) == 1
    row = rows[0]
    assert (row["content"], row["project"], row["priority"], row["due_time"], row["labels"]) == (
        'Café, "quoted"',
        "Work",
        "p2",
        "09:30",
        "office",
    )
    assert row["is_completed"] == "no"
