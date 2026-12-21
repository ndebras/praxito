"""What every kind of agenda gives."""

from dataclasses import dataclass
from datetime import date, datetime
from typing import Protocol
from zoneinfo import ZoneInfo

REFRESH_SECONDS = 300
RETRY_SECONDS = 60


class AgendaError(Exception):
    """The agenda could not be read; the message never holds its link or password."""


@dataclass(frozen=True, slots=True)
class Appointment:
    id: str
    title: str
    location: str
    # Dates when it lasts whole days; `end` is then the day after the last one.
    start: datetime | date
    end: datetime | date
    all_day: bool


class AgendaReader(Protocol):
    # The last read failed: `between` answers from the last copy.
    failed: bool

    @property
    def name(self) -> str:
        """How the user recognises it."""

    def check(self) -> None:
        """Reads the agenda now; raises AgendaError when it cannot."""

    def between(self, first: date, last: date, zone: ZoneInfo) -> list[Appointment]:
        """Appointments from `first` to `last` (included), recurring ones on each date."""


def local(moment: datetime, zone: ZoneInfo) -> datetime:
    """In the user's zone; a time without a zone is already in it."""
    return moment.replace(tzinfo=zone) if moment.tzinfo is None else moment.astimezone(zone)
