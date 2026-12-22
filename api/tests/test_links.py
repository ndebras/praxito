import socket
from collections.abc import Callable
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from praxis import links
from praxis.domain.text import plain_title
from praxis.links import page_title

HOSTS = {
    "site.example": ["93.184.215.14"],
    "accounts.example": ["93.184.215.15"],
    "inside.example": ["10.0.0.5"],
    "both.example": ["93.184.215.14", "127.0.0.1"],
}


@pytest.fixture(autouse=True)
def names(monkeypatch: pytest.MonkeyPatch) -> None:
    def getaddrinfo(host: str, port: int, **_: Any) -> list[tuple[Any, ...]]:
        if host.replace(".", "").isdigit() or ":" in host:
            found = [host]
        elif host in HOSTS:
            found = HOSTS[host]
        else:
            raise socket.gaierror("unknown")
        family = socket.AF_INET6 if ":" in host else socket.AF_INET
        return [(family, socket.SOCK_STREAM, 6, "", (address, port)) for address in found]

    monkeypatch.setattr(links.socket, "getaddrinfo", getaddrinfo)


def page(content: str | bytes, **headers: str) -> httpx.Response:
    return httpx.Response(200, content=content, headers={"Content-Type": "text/html", **headers})


def read(url: str, answer: Callable[[httpx.Request], httpx.Response]) -> str | None:
    return page_title(url, httpx.MockTransport(answer))


def test_connects_to_the_checked_address_with_the_name_of_the_site() -> None:
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return page("<html><head><title>\n Tom &amp; Ann \n</title>")

    assert read("https://site.example/a?b=1", answer) == "Tom & Ann"
    assert str(seen[0].url) == "https://93.184.215.14/a?b=1"
    assert seen[0].headers["Host"] == "site.example"
    assert seen[0].extensions["sni_hostname"] == "site.example"


@pytest.mark.parametrize(
    "url",
    [
        "http://127.0.0.1/",
        "http://169.254.169.254/latest",
        "http://[::1]/",
        "http://[::ffff:10.0.0.1]/",
        "http://inside.example/",
        "http://both.example/",
        "http://nowhere.example/",
        "https://site.example:8081/",
        "https://me:secret@site.example/",
        "file:///etc/passwd",
        "ftp://site.example/",
        "not an address",
        "",
    ],
)
def test_never_reads_an_address_that_is_not_public(url: str) -> None:
    def answer(_: httpx.Request) -> httpx.Response:
        raise AssertionError("called")

    assert read(url, answer) is None


def test_checks_each_redirect() -> None:
    def to(location: str) -> Callable[[httpx.Request], httpx.Response]:
        def answer(request: httpx.Request) -> httpx.Response:
            if request.url.path == "/start":
                return httpx.Response(302, headers={"Location": location})
            return page("<title>There</title>")

        return answer

    assert read("https://site.example/start", to("/end")) == "There"
    assert read("https://site.example/start", to("http://inside.example/")) is None
    assert read("https://site.example/start", to("/start")) is None
    # A sign-in page says nothing of the page behind it.
    assert read("https://site.example/start", to("/login?next=/start")) is None
    assert read("https://site.example/start", to("https://accounts.example/x")) is None


@pytest.mark.parametrize(
    ("content", "headers", "title"),
    [
        (b"<title>Caf\xe9</title>", {"Content-Type": "text/html; charset=latin-1"}, "Café"),
        (b'<meta charset="latin-1"><title>Caf\xe9</title>', {}, "Café"),
        (b'<meta charset="none"><title>x</title>', {}, "x"),
        ('<meta property="og:title" content="Shared"><title> </title>', {}, "Shared"),
        ("<svg><title>icon</title></svg><title>Page</title>", {}, "Page"),
        (f"<title>{'a' * 300}</title>", {}, "a" * 199 + "…"),
        ("<p>nothing</p>", {}, None),
        ("%PDF", {"Content-Type": "application/pdf"}, None),
        (b"x" * (links.MAX_BYTES + 10) + b"<title>late</title>", {}, None),
    ],
)
def test_titles(content: str | bytes, headers: dict[str, str], title: str | None) -> None:
    assert read("https://site.example/", lambda _: page(content, **headers)) == title


def test_errors_and_slow_pages_have_no_title(monkeypatch: pytest.MonkeyPatch) -> None:
    def down(_: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("slow")

    assert read("https://site.example/", down) is None
    assert read("https://site.example/", lambda _: httpx.Response(403)) is None
    monkeypatch.setattr(links, "SECONDS", -1.0)
    assert read("https://site.example/", lambda _: page("<p>")) is None


def test_route(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("praxis.api.links.page_title", lambda url: f"Title of {url}")
    answer = client.post("/api/v1/links/title", json={"url": "https://site.example"})
    assert answer.json() == {"title": "Title of https://site.example"}
    client.cookies.clear()
    assert client.post("/api/v1/links/title", json={"url": "x"}).status_code == 401


def test_titles_without_markdown() -> None:
    assert plain_title("Read [a page](https://a.be/x) now") == "Read a page now"
    assert plain_title("Fix [x] (later)") == "Fix [x] (later)"
