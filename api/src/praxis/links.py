"""The title of a web page, for a link pasted alone (SAI-06).

The server reads an address someone gave it, so it must not become a way into its own
network: only http(s) on the usual ports, only public addresses, and the connection goes
to the very address that was checked (a name could resolve to another one the second
time). Each redirect is checked again. The time and the size read are limited.
"""

import logging
import re
import socket
from html.parser import HTMLParser
from ipaddress import IPv6Address, ip_address
from time import monotonic

import httpx

logger = logging.getLogger(__name__)

SECONDS = 5.0
MAX_BYTES = 1024 * 1024
MAX_REDIRECTS = 5
MAX_LENGTH = 200
HEADERS = {
    "User-Agent": "Mozilla/5.0 (compatible; Praxito link titles)",
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "fr,en;q=0.8",
}
# A redirect there means that the page needs an account: its title says nothing.
SIGN_IN = re.compile(r"(^|[./_-])(log-?in|sign-?in|sso|auth|oauth2?|accounts?)([./_-]|$)", re.I)
CHARSET = re.compile(rb"<meta[^>]+charset=[\"']?([\w-]+)", re.I)


class UnreadableError(Exception):
    """The page cannot or must not be read."""


def is_public(address: str) -> bool:
    ip = ip_address(address)
    if isinstance(ip, IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    return ip.is_global and not ip.is_multicast


def resolve(host: str, port: int) -> str:
    """A public address of the host. One private address among them is enough to refuse."""
    try:
        found = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (OSError, UnicodeError) as error:
        raise UnreadableError(f"unknown host: {error}") from error
    # IPv4 first: the server may have no IPv6 route.
    addresses = [str(info[4][0]) for info in sorted(found, key=lambda info: info[0].value)]
    if not addresses or not all(is_public(address) for address in addresses):
        raise UnreadableError("not a public address")
    return addresses[0]


class _Title(HTMLParser):
    """The first <title> of the page (not one of a drawing), else its og:title."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.text = ""
        self.shared = ""
        self.done = False
        self._inside = False
        self._drawing = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "svg":
            self._drawing = True
        elif tag == "title" and not self._drawing:
            self._inside = True
        elif tag == "meta" and ("property", "og:title") in attrs:
            self.shared = self.shared or dict(attrs).get("content") or ""

    def handle_endtag(self, tag: str) -> None:
        if tag == "svg":
            self._drawing = False
        elif tag == "title" and self._inside:
            self._inside = False
            self.done = self.done or bool(self.text.strip())

    def handle_data(self, data: str) -> None:
        if self._inside and not self.done:
            self.text += data


def title_in(content: bytes, charset: str | None) -> str | None:
    if charset is None and (declared := CHARSET.search(content[:4096])):
        charset = declared[1].decode("ascii")
    try:
        text = content.decode(charset or "utf-8", errors="replace")
    except LookupError:
        text = content.decode("utf-8", errors="replace")
    parser = _Title()
    parser.feed(text)
    title = " ".join((parser.text if parser.text.strip() else parser.shared).split())
    if len(title) > MAX_LENGTH:
        title = title[: MAX_LENGTH - 1].rstrip() + "…"
    return title or None


def _checked(url: httpx.URL) -> tuple[httpx.URL, str]:
    """The address to connect to instead of the host, and the host."""
    default = {"http": 80, "https": 443}.get(url.scheme)
    if default is None or url.port not in (None, default) or not url.host or url.userinfo:
        raise UnreadableError("only http and https addresses on the usual ports")
    return url.copy_with(host=resolve(url.host, default)), url.host


def _read(http: httpx.Client, address: str) -> str | None:
    deadline = monotonic() + SECONDS
    url = httpx.URL(address)
    for step in range(MAX_REDIRECTS + 1):
        target, host = _checked(url)
        request = http.build_request(
            "GET",
            target,
            headers={**HEADERS, "Host": url.netloc.decode("ascii")},
            extensions={"sni_hostname": url.raw_host.decode("ascii")},
        )
        response = http.send(request, stream=True)
        try:
            if response.is_redirect:
                url = url.join(response.headers["Location"])
                if monotonic() > deadline:
                    raise UnreadableError("too slow")
                continue
            if step and (SIGN_IN.search(url.host) or SIGN_IN.search(url.path)):
                raise UnreadableError("needs an account")
            kind = response.headers.get("Content-Type", "").split(";")[0].strip().lower()
            if response.status_code != 200 or kind not in ("text/html", "application/xhtml+xml"):
                raise UnreadableError(f"{host}: {response.status_code} {kind}")
            content = bytearray()
            for chunk in response.iter_bytes(64 * 1024):
                content += chunk
                if b"</title>" in content.lower() or len(content) >= MAX_BYTES:
                    break
                if monotonic() > deadline:
                    raise UnreadableError("too slow")
            return title_in(bytes(content[:MAX_BYTES]), response.charset_encoding)
        finally:
            response.close()
    raise UnreadableError("too many redirects")


def page_title(address: str, transport: httpx.BaseTransport | None = None) -> str | None:
    """The title of the page, or None when it has none or cannot be read."""
    try:
        with httpx.Client(transport=transport, timeout=3, trust_env=False) as http:
            return _read(http, address)
    except (UnreadableError, httpx.HTTPError, httpx.InvalidURL, ValueError) as error:
        logger.info("no title read: %s", type(error).__name__)
        return None
