"""The main calendar of an Exchange account, read through Exchange Web Services."""

import logging
from datetime import date, datetime, time, timedelta
from threading import Lock
from time import monotonic
from zoneinfo import ZoneInfo

import requests
from exchangelib import DELEGATE, Account, Configuration, Credentials, EWSDateTime
from exchangelib.errors import EWSError, UnauthorizedError
from exchangelib.items import CalendarItem
from exchangelib.protocol import BaseProtocol

from praxis.appointments.base import (
    REFRESH_SECONDS,
    RETRY_SECONDS,
    AgendaError,
    Appointment,
    local,
)

logger = logging.getLogger(__name__)
BaseProtocol.TIMEOUT = 10  # seconds; two minutes by default

# A refused password is not tried again soon: Exchange locks accounts that insist.
REFUSED_RETRY_SECONDS = 3600
MAX_ITEMS = 1000
# Periods kept, the latest read: moving back and forth in the calendar stays quick.
KEPT_RANGES = 20

_FIELDS = ("subject", "location", "start", "end", "is_all_day", "is_cancelled")


class RefusedError(AgendaError):
    pass


class ExchangeReader:
    """Asks the server for the period shown, again after five minutes."""

    def __init__(self, server: str, email: str, password: str):
        self._server, self._email, self._password = server, email, password
        self._lock = Lock()
        self._account: Account | None = None
        # By period: when to read it again, and what was read.
        self._copies: dict[tuple[date, date, str], tuple[float, list[Appointment]]] = {}
        self._pause_until = 0.0
        self.failed = False

    @property
    def name(self) -> str:
        return self._email

    def check(self) -> None:
        today = datetime.now(ZoneInfo("UTC")).date()
        self._read(today, today, ZoneInfo("UTC"))

    def between(self, first: date, last: date, zone: ZoneInfo) -> list[Appointment]:
        key = (first, last, zone.key)
        with self._lock:
            next_read, copy = self._copies.get(key, (0.0, []))
            if monotonic() < max(next_read, self._pause_until):
                return copy
            try:
                copy = self._read(first, last, zone)
            except AgendaError as error:
                logger.warning("appointments not read: %s", error)
                self.failed = True
                refused = isinstance(error, RefusedError)
                self._pause_until = monotonic() + (
                    REFUSED_RETRY_SECONDS if refused else RETRY_SECONDS
                )
                return copy
            self.failed = False
            self._copies.pop(key, None)
            self._copies[key] = (monotonic() + REFRESH_SECONDS, copy)
            while len(self._copies) > KEPT_RANGES:
                del self._copies[next(iter(self._copies))]
            return copy

    def _read(self, first: date, last: date, zone: ZoneInfo) -> list[Appointment]:
        start = datetime.combine(first, time.min, zone)
        end = datetime.combine(last + timedelta(days=1), time.min, zone)
        try:
            if self._account is None:
                self._account = self._open()
            view = self._account.calendar.view(
                start=EWSDateTime.from_datetime(start),
                end=EWSDateTime.from_datetime(end),
                max_items=MAX_ITEMS,
            )
            found = [_appointment(item, zone) for item in view.only(*_FIELDS) if _shown(item)]
        except UnauthorizedError:
            self._account = None
            raise RefusedError("the server refused the email address or the password") from None
        except (EWSError, requests.RequestException, ValueError) as error:
            self._account = None
            raise AgendaError(f"no usable answer ({type(error).__name__})") from None
        # The server also gives those that end when the period starts.
        opening = (first.isoformat(), start.isoformat())
        return [a for a in found if a.end.isoformat() not in opening or a.start == a.end]

    def _open(self) -> Account:
        config = Configuration(
            server=self._server, credentials=Credentials(self._email, self._password)
        )
        return Account(self._email, config=config, autodiscover=False, access_type=DELEGATE)


def _shown(item: object) -> bool:
    return isinstance(item, CalendarItem) and not item.is_cancelled


def _appointment(item: CalendarItem, zone: ZoneInfo) -> Appointment:
    start: datetime | date
    end: datetime | date
    if item.is_all_day:
        # exchangelib gives the last day itself.
        start = date(item.start.year, item.start.month, item.start.day)
        end = date(item.end.year, item.end.month, item.end.day) + timedelta(days=1)
    else:
        start = local(datetime.fromisoformat(item.start.isoformat()), zone)
        end = local(datetime.fromisoformat(item.end.isoformat()), zone)
    return Appointment(
        id=f"{item.id}:{start.isoformat()}",
        title=(item.subject or "").strip() or "Busy",
        location=(item.location or "").strip(),
        start=start,
        end=end,
        all_day=bool(item.is_all_day),
    )
