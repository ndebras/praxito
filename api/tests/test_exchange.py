"""The Exchange agenda, against a fake server that speaks EWS over the real library."""

import re
from base64 import b64encode
from collections.abc import Iterator
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pytest
import requests
from exchangelib.protocol import BaseProtocol, CachingProtocol

from praxis.appointments import exchange
from praxis.appointments.base import AgendaError
from praxis.appointments.exchange import ExchangeReader

BRUSSELS = ZoneInfo("Europe/Brussels")
MONDAY, SUNDAY = date(2027, 1, 4), date(2027, 1, 10)
MESSAGES = "http://schemas.microsoft.com/exchange/services/2006/messages"
TYPES = "http://schemas.microsoft.com/exchange/services/2006/types"


def item(key: str, subject: str, start: str, end: str, extra: str = "") -> str:
    all_day = "true" if "all-day" in key else "false"
    return (
        f'<t:CalendarItem><t:ItemId Id="{key}" ChangeKey="c"/><t:Subject>{subject}</t:Subject>'
        f"<t:Start>{start}</t:Start><t:End>{end}</t:End>"
        f"<t:IsAllDayEvent>{all_day}</t:IsAllDayEvent>{extra}"
        '<t:StartTimeZone Id="Romance Standard Time"/><t:EndTimeZone Id="Romance Standard Time"/>'
        "</t:CalendarItem>"
    )


ITEMS = [
    item("before", "Ends as the week starts", "2027-01-03T22:00:00Z", "2027-01-03T23:00:00Z"),
    item(
        "meeting",
        "Meeting",
        "2027-01-05T09:00:00Z",
        "2027-01-05T10:00:00Z",
        "<t:Location>Room 2</t:Location>",
    ),
    item("all-day", "Trip", "2027-01-06T23:00:00Z", "2027-01-08T23:00:00Z"),
    item(
        "off",
        "Canceled: x",
        "2027-01-05T09:00:00Z",
        "2027-01-05T10:00:00Z",
        "<t:IsCancelled>true</t:IsCancelled>",
    ),
]


class Server(requests.adapters.BaseAdapter):
    accepted = "right"
    down = False
    finds = 0

    def send(self, request: requests.PreparedRequest, **_: object) -> requests.Response:  # type: ignore[override]
        if Server.down:
            raise requests.ConnectionError("cannot reach ex.example.com with s3cret")
        assert request.url == "https://ex.example.com/EWS/Exchange.asmx"
        response = requests.Response()
        response.request, response.url = request, request.url
        expected = b64encode(f"me@example.com:{Server.accepted}".encode()).decode()
        if request.headers.get("Authorization") != f"Basic {expected}":
            response.status_code = 401
            response.headers["WWW-Authenticate"] = 'Basic realm="ex"'
            response._content = b""
            return response
        body = request.body if isinstance(request.body, str) else (request.body or b"").decode()
        found = re.search(r"<\w+:Body><\w+:(\w+)", body)
        assert found is not None
        response.status_code = 200
        response.headers["Content-Type"] = "text/xml"
        response._content = self.answer(found[1], body).encode()
        return response

    def close(self) -> None:
        pass

    def answer(self, operation: str, body: str) -> str:
        if operation == "FindItem":
            Server.finds += 1
            content = [
                f'<m:RootFolder TotalItemsInView="{len(ITEMS)}" IncludesLastItemInRange="true">'
                f"<t:Items>{''.join(ITEMS)}</t:Items></m:RootFolder>"
            ]
        elif operation == "GetFolder":
            content = [
                '<m:Folders><t:CalendarFolder><t:FolderId Id="cal" ChangeKey="c"/>'
                "<t:FolderClass>IPF.Appointment</t:FolderClass>"
                "<t:DisplayName>Calendar</t:DisplayName></t:CalendarFolder></m:Folders>"
            ]
        elif operation == "GetItem":  # one message per item asked for
            asked = re.findall(r'ItemId Id="([^"]+)"', body)
            content = [
                f"<m:Items>{found}</m:Items>"
                for key in asked
                for found in ITEMS
                if f'Id="{key}"' in found
            ]
        else:  # ConvertId, to find out the version and the way to sign in
            content = [""]
        message = f"{operation}ResponseMessage"
        answers = "".join(
            f'<m:{message} ResponseClass="Success"><m:ResponseCode>NoError</m:ResponseCode>'
            f"{part}</m:{message}>"
            for part in content
        )
        return (
            '<?xml version="1.0" encoding="utf-8"?>'
            '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">'
            f'<s:Header><h:ServerVersionInfo xmlns:h="{TYPES}" MajorVersion="15" MinorVersion="2"'
            ' MajorBuildNumber="1544" MinorBuildNumber="4" Version="V2017_07_11"/></s:Header>'
            f'<s:Body xmlns:m="{MESSAGES}" xmlns:t="{TYPES}"><m:{operation}Response>'
            f"<m:ResponseMessages>{answers}</m:ResponseMessages>"
            f"</m:{operation}Response></s:Body></s:Envelope>"
        )


@pytest.fixture(autouse=True)
def server(monkeypatch: pytest.MonkeyPatch) -> Iterator[type[Server]]:
    monkeypatch.setattr(
        BaseProtocol, "HTTP_ADAPTER_CLS", type("Adapter", (Server,), {"__init__": _init})
    )
    monkeypatch.setattr(Server, "down", False)
    monkeypatch.setattr(Server, "finds", 0)
    CachingProtocol.clear_cache()
    yield Server
    CachingProtocol.clear_cache()


def _init(self: Server, **_: object) -> None:
    requests.adapters.BaseAdapter.__init__(self)


def reader(typed: str = "right") -> ExchangeReader:
    return ExchangeReader("ex.example.com", "me@example.com", typed)


def test_reads_the_calendar_in_the_users_zone() -> None:
    account = reader()
    account.check()
    found = account.between(MONDAY, SUNDAY, BRUSSELS)
    assert [(a.title, a.location, a.start, a.end, a.all_day) for a in found] == [
        (
            "Meeting",
            "Room 2",
            datetime(2027, 1, 5, 10, tzinfo=BRUSSELS),
            datetime(2027, 1, 5, 11, tzinfo=BRUSSELS),
            False,
        ),
        ("Trip", "", date(2027, 1, 7), date(2027, 1, 9), True),
    ]
    assert account.name == "me@example.com"


def test_keeps_what_it_read(monkeypatch: pytest.MonkeyPatch, server: type[Server]) -> None:
    now = 1000.0
    monkeypatch.setattr(exchange, "monotonic", lambda: now)
    monkeypatch.setattr(exchange, "KEPT_RANGES", 1)
    account = reader()
    assert len(account.between(MONDAY, SUNDAY, BRUSSELS)) == 2
    account.between(MONDAY, SUNDAY, BRUSSELS)
    assert server.finds == 1
    now += exchange.REFRESH_SECONDS
    server.down = True
    assert len(account.between(MONDAY, SUNDAY, BRUSSELS)) == 2
    assert account.failed
    server.down = False
    account.between(MONDAY, SUNDAY, BRUSSELS)
    assert server.finds == 1  # not asked again at once
    now += exchange.RETRY_SECONDS
    account.between(MONDAY, MONDAY, BRUSSELS)
    assert not account.failed
    assert len(account._copies) == 1


def test_a_refused_password_is_not_tried_again_soon(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    now = 1000.0
    monkeypatch.setattr(exchange, "monotonic", lambda: now)
    account = reader("wr0ng")
    with pytest.raises(AgendaError, match="refused the email address or the password"):
        account.check()
    assert account.between(MONDAY, SUNDAY, BRUSSELS) == []
    assert account.failed
    assert account._pause_until == now + exchange.REFUSED_RETRY_SECONDS
    assert "wr0ng" not in caplog.text


def test_says_nothing_secret_when_the_server_is_unreachable(server: type[Server]) -> None:
    server.down = True
    with pytest.raises(AgendaError) as error:
        reader().check()
    assert "s3cret" not in str(error.value)
