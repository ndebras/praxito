import logging
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis import appointments
from praxis.appointments import Agendas
from praxis.appointments import ics as ics_module
from praxis.appointments.exchange import ExchangeReader
from praxis.appointments.ics import IcsReader
from praxis.models import Agenda
from praxis.vault import Vault

BRUSSELS = ZoneInfo("Europe/Brussels")
MONDAY, SUNDAY = date(2027, 1, 4), date(2027, 1, 10)
LINK = "https://mail.example.com/owa/calendar/s3cret/calendar.ics"


def ics(*events: str) -> bytes:
    body = "\r\n".join(f"BEGIN:VEVENT\r\n{event}\r\nEND:VEVENT" for event in events)
    return (
        f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//x//y//EN\r\n{body}\r\nEND:VCALENDAR\r\n"
    ).encode()


# As Exchange publishes them: Windows zone names, moved and deleted occurrences.
AGENDA = ics(
    "UID:standup\r\nSUMMARY:Standup\r\nLOCATION:Room 2\r\n"
    "DTSTART;TZID=Romance Standard Time:20261207T090000\r\n"
    "DTEND;TZID=Romance Standard Time:20261207T091500\r\n"
    "RRULE:FREQ=DAILY;BYDAY=MO,TU,WE\r\n"
    "EXDATE;TZID=Romance Standard Time:20270105T090000",
    "UID:standup\r\nSUMMARY:Standup (moved)\r\n"
    "RECURRENCE-ID;TZID=Romance Standard Time:20270106T090000\r\n"
    "DTSTART;TZID=Romance Standard Time:20270106T140000\r\n"
    "DTEND;TZID=Romance Standard Time:20270106T141500",
    "UID:trip\r\nSUMMARY:Trip\r\nDTSTART;VALUE=DATE:20270107\r\nDTEND;VALUE=DATE:20270109",
    "UID:utc\r\nDTSTART:20270108T083000Z\r\nDTEND:20270108T090000Z",
    "UID:off\r\nSUMMARY:Off\r\nSTATUS:CANCELLED\r\nDTSTART:20270108T083000Z\r\nDTEND:20270108T090000Z",
    "UID:01ABC@praxito\r\nSUMMARY:A task\r\nDTSTART:20270108T083000Z\r\nDTEND:20270108T090000Z",
    "UID:later\r\nSUMMARY:Later\r\nDTSTART:20270208T083000Z\r\nDTEND:20270208T090000Z",
)


class Server:
    """Answers what it is told, and counts the calls."""

    def __init__(self, content: bytes = AGENDA, status: int = 200):
        self.content, self.status, self.urls = content, status, list[str]()

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.urls.append(str(request.url))
        if self.status == 0:
            raise httpx.ConnectError(f"cannot reach {request.url}")
        return httpx.Response(self.status, content=self.content)


def feed_of(server: Server, url: str = LINK) -> IcsReader:
    return IcsReader(url, transport=httpx.MockTransport(server))


def test_places_appointments_in_the_users_zone() -> None:
    found = feed_of(Server()).between(MONDAY, SUNDAY, BRUSSELS)
    found.sort(key=lambda a: (not a.all_day, str(a.start)))
    assert [(a.title, a.start, a.all_day) for a in found] == [
        ("Trip", date(2027, 1, 7), True),
        ("Standup", datetime(2027, 1, 4, 9, tzinfo=BRUSSELS), False),
        ("Standup (moved)", datetime(2027, 1, 6, 14, tzinfo=BRUSSELS), False),
        ("Busy", datetime(2027, 1, 8, 9, 30, tzinfo=BRUSSELS), False),
    ]
    assert found[0].end == date(2027, 1, 9)
    assert found[1].location == "Room 2"
    assert len({a.id for a in found}) == 4


def test_reads_the_link_again_after_a_while(monkeypatch: pytest.MonkeyPatch) -> None:
    now = 1000.0
    monkeypatch.setattr(ics_module, "monotonic", lambda: now)
    server = Server()
    feed = feed_of(server, LINK.replace("https", "webcal"))
    feed.between(MONDAY, SUNDAY, BRUSSELS)
    feed.between(MONDAY, SUNDAY, BRUSSELS)
    assert server.urls == [LINK]
    now += ics_module.REFRESH_SECONDS
    server.content = ics()
    assert feed.between(MONDAY, SUNDAY, BRUSSELS) == []
    assert len(server.urls) == 2


def test_keeps_the_last_copy_and_the_secret_when_the_link_fails(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    now = 1000.0
    monkeypatch.setattr(ics_module, "monotonic", lambda: now)
    monkeypatch.setattr(ics_module, "MAX_BYTES", len(AGENDA))
    server = Server()
    feed = feed_of(server)
    assert len(feed.between(MONDAY, SUNDAY, BRUSSELS)) == 4
    for status, content in (
        (0, b""),
        (404, b""),
        (200, b"<html>sign in</html>"),
        (200, AGENDA * 2),
    ):
        now += ics_module.REFRESH_SECONDS
        server.status, server.content = status, content
        assert len(feed.between(MONDAY, SUNDAY, BRUSSELS)) == 4
        assert feed.failed
    now += ics_module.RETRY_SECONDS
    server.content = AGENDA
    feed.between(MONDAY, SUNDAY, BRUSSELS)
    assert not feed.failed
    assert "appointments not read: no answer (ConnectError)" in caplog.text
    assert "s3cret" not in caplog.text


def test_nothing_when_the_first_read_fails() -> None:
    feed = feed_of(Server(status=500))
    assert feed.between(MONDAY, SUNDAY, BRUSSELS) == []
    assert feed.failed


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Server:
    """What every ICS link of the app answers."""
    server = Server()
    monkeypatch.setattr(
        appointments, "IcsReader", lambda url: IcsReader(url, httpx.MockTransport(server))
    )
    return server


def agendas_of(client: TestClient) -> Agendas:
    found: Agendas = client.app.state.agendas  # type: ignore[attr-defined]
    return found


WEEK = {"start": "2027-01-04", "days": 7}
ICS = {"kind": "ics", "url": LINK}


def test_connects_reads_and_disconnects_agendas(
    client: TestClient, session: Session, server: Server
) -> None:
    empty = {"configured": False, "failed": [], "appointments": []}
    assert client.get("/api/v1/appointments", params=WEEK).json() == empty

    first = client.post("/api/v1/settings/agendas", json=ICS).json()
    assert first == {
        "id": first["id"],
        "kind": "ics",
        "name": "mail.example.com",
        "status": "ok",
    }
    server.content = ics(
        "UID:gym\r\nSUMMARY:Gym\r\nDTSTART:20270104T070000Z\r\nDTEND:20270104T080000Z"
    ).replace(b"VERSION:2.0", b"VERSION:2.0\r\nX-WR-CALNAME:Home")
    second = client.post("/api/v1/settings/agendas", json=ICS).json()
    assert second["name"] == "Home"
    assert client.get("/api/v1/settings/agendas").json() == [first, second]
    assert all("s3cret" not in agenda.access for agenda in session.scalars(select(Agenda)))

    # After a restart, only the database is known.
    agendas_of(client)._readers.clear()
    server.content = AGENDA
    body = client.get("/api/v1/appointments", params=WEEK).json()
    assert body["configured"]
    assert len(body["appointments"]) == 8
    trip = body["appointments"][0]
    assert trip["agenda"] in ("mail.example.com", "Home")
    assert (trip["start"], trip["end"], trip["all_day"]) == ("2027-01-07", "2027-01-09", True)
    assert body["appointments"][2]["start"] == "2027-01-04T09:00:00+01:00"

    url = f"/api/v1/settings/agendas/{first['id']}"
    assert client.delete(url).status_code == 204
    assert client.delete(url).status_code == 404
    assert client.get("/api/v1/settings/agendas").json() == [second]


def test_names_the_agendas_that_do_not_answer(client: TestClient, server: Server) -> None:
    client.post("/api/v1/settings/agendas", json=ICS)
    agendas_of(client)._readers.clear()
    server.status = 500
    body = client.get("/api/v1/appointments", params=WEEK).json()
    assert body == {"configured": True, "failed": ["mail.example.com"], "appointments": []}
    assert client.get("/api/v1/settings/agendas").json()[0]["status"] == "failed"


def test_refuses_an_agenda_it_cannot_read(
    client: TestClient, session: Session, server: Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    server.content = b"<html>sign in</html>"
    answer = client.post("/api/v1/settings/agendas", json=ICS)
    assert answer.status_code == 422
    assert answer.json()["error"]["message"] == (
        "This agenda could not be read: it is not an ICS calendar."
    )
    for url in ("http://mail.example.com/x.ics", "file:///etc/passwd", "https:// /x"):
        bad = client.post("/api/v1/settings/agendas", json={"kind": "ics", "url": url})
        assert bad.status_code == 422
    assert session.scalars(select(Agenda)).all() == []
    monkeypatch.setattr("praxis.api.appointments.MAX_AGENDAS", 0)
    assert "At most" in client.post("/api/v1/settings/agendas", json=ICS).text


def test_connects_an_exchange_account(
    client: TestClient, session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ExchangeReader, "check", lambda self: None)
    account = {"server": "ex.example.com", "email": "me@example.com", "password": "s3cret"}
    answer = client.post("/api/v1/settings/agendas", json={"kind": "exchange", **account})
    assert (answer.json()["kind"], answer.json()["name"]) == ("exchange", "me@example.com")
    assert "s3cret" not in answer.text
    assert "s3cret" not in session.scalars(select(Agenda)).one().access
    for server in ("https://ex.example.com", "ex.example.com/x", "a b"):
        bad = client.post(
            "/api/v1/settings/agendas", json={"kind": "exchange", **account, "server": server}
        )
        assert bad.status_code == 422


def test_an_api_token_cannot_see_nor_change_the_agendas(client: TestClient, server: Server) -> None:
    token = client.post("/api/v1/tokens", json={"name": "script"}).json()["token"]
    client.cookies.clear()
    headers = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/v1/appointments", params=WEEK, headers=headers).status_code == 200
    assert client.get("/api/v1/settings/agendas", headers=headers).status_code in (401, 403)
    answer = client.post("/api/v1/settings/agendas", json=ICS, headers=headers)
    assert answer.status_code in (401, 403)


def test_an_agenda_sealed_with_another_secret_is_locked(client: TestClient, server: Server) -> None:
    client.post("/api/v1/settings/agendas", json=ICS)
    client.app.state.agendas = Agendas(Vault("another secret"))  # type: ignore[attr-defined]
    assert client.get("/api/v1/settings/agendas").json()[0]["status"] == "locked"
    body = client.get("/api/v1/appointments", params=WEEK).json()
    assert body == {"configured": True, "failed": ["mail.example.com"], "appointments": []}


def test_vault() -> None:
    sealed = Vault("a").seal({"password": "p"})
    assert Vault("a").open(sealed) == {"password": "p"}
    assert Vault("b").open(sealed) is None
