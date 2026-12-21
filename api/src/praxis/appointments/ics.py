"""An agenda read from its published ICS (iCal) link."""

import logging
import re
from collections.abc import Iterable
from datetime import date, datetime, time, timedelta
from threading import Lock
from time import monotonic
from typing import Any
from zoneinfo import ZoneInfo

import httpx
import recurring_ical_events
from icalendar import Calendar

from praxis.appointments.base import (
    REFRESH_SECONDS,
    RETRY_SECONDS,
    AgendaError,
    Appointment,
    local,
)

logger = logging.getLogger(__name__)
# At INFO, httpx logs every URL it calls, and this one is a secret.
logging.getLogger("httpx").setLevel(logging.WARNING)

MAX_BYTES = 20 * 1024 * 1024
# Ends the UID of every event of Praxito's own feeds: an agenda that subscribes to one
# would otherwise send the tasks back as appointments.
OWN_UID_SUFFIX = "@praxito"


class IcsReader:
    """The calendar behind the link, read again after five minutes."""

    def __init__(self, url: str, transport: httpx.BaseTransport | None = None):
        # Agendas often give their link as webcal://, which is HTTPS under another name.
        self._url = re.sub(r"^webcal://", "https://", url)
        self._http = httpx.Client(transport=transport, timeout=10, follow_redirects=True)
        self._lock = Lock()
        self._calendar: Calendar | None = None
        self._next_read = 0.0
        self.failed = False

    @property
    def name(self) -> str:
        """The calendar's own name, else the host of its link."""
        given = str(self._calendar.get("X-WR-CALNAME", "")).strip() if self._calendar else ""
        return given[:100] or httpx.URL(self._url).host

    def between(self, first: date, last: date, zone: ZoneInfo) -> list[Appointment]:
        with self._lock:
            if monotonic() >= self._next_read:
                self._refresh()
            if self._calendar is None:
                return []
            found = recurring_ical_events.of(self._calendar, skip_bad_series=True).between(
                datetime.combine(first, time.min, zone),
                datetime.combine(last + timedelta(days=1), time.min, zone),
            )
            return list(_appointments(found, zone))

    def check(self) -> None:
        self._calendar = _parse(self._download())
        self.failed = False
        self._next_read = monotonic() + REFRESH_SECONDS

    def _refresh(self) -> None:
        try:
            self.check()
        except AgendaError as error:
            logger.warning("appointments not read: %s", error)
            self.failed = True
            self._next_read = monotonic() + RETRY_SECONDS

    def _download(self) -> bytes:
        content = bytearray()
        try:
            with self._http.stream("GET", self._url) as response:
                if response.status_code != 200:
                    raise AgendaError(f"the server answered {response.status_code}")
                for chunk in response.iter_bytes():
                    content += chunk
                    if len(content) > MAX_BYTES:
                        raise AgendaError("it is larger than 20 MB")
        except (httpx.HTTPError, httpx.InvalidURL) as error:
            raise AgendaError(f"no answer ({type(error).__name__})") from None
        return bytes(content)


def _parse(content: bytes) -> Calendar:
    try:
        calendar = Calendar.from_ical(content)
    except (ValueError, KeyError, IndexError) as error:
        raise AgendaError("it is not an ICS calendar") from error
    if not isinstance(calendar, Calendar):
        raise AgendaError("it is not an ICS calendar")
    return calendar


def _appointments(events: Iterable[Any], zone: ZoneInfo) -> Iterable[Appointment]:
    for event in events:
        uid = str(event.get("UID", ""))
        if uid.endswith(OWN_UID_SUFFIX) or str(event.get("STATUS", "")).upper() == "CANCELLED":
            continue
        start, end = event.start, event.end
        all_day = not isinstance(start, datetime)
        if not all_day:
            start, end = local(start, zone), local(end, zone)
        yield Appointment(
            id=f"{uid}:{start.isoformat()}",
            title=str(event.get("SUMMARY", "")).strip() or "Busy",
            location=str(event.get("LOCATION", "")).strip(),
            start=start,
            end=end,
            all_day=all_day,
        )
