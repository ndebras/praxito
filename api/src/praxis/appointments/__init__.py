"""Appointments of the user's other agendas, shown on the calendar (PLA-09).

Read-only: Praxito never writes to an agenda and keeps the appointments in memory only.
Links and passwords are encrypted in the database; neither they nor an error quoting them
is ever logged or sent back.
"""

import logging
from collections.abc import Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import date
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import FastAPI
from sqlalchemy import select
from sqlalchemy.orm import Session

from praxis.appointments.base import AgendaError, AgendaReader, Appointment
from praxis.appointments.ics import IcsReader
from praxis.models import Agenda
from praxis.vault import Vault

__all__ = ["AgendaError", "Agendas", "Appointment", "OpenAgenda", "install_appointments", "read"]

logger = logging.getLogger(__name__)


def make_reader(kind: str, access: dict[str, Any]) -> AgendaReader:
    if kind == "exchange":
        # Loaded when needed only: the library is large.
        from praxis.appointments.exchange import ExchangeReader

        return ExchangeReader(**access)
    return IcsReader(**access)


@dataclass(frozen=True, slots=True)
class OpenAgenda:
    agenda: Agenda
    # None when its access was sealed with another secret: it must be connected again.
    reader: AgendaReader | None


class Agendas:
    """The readers of the agendas, kept between requests with what they read."""

    def __init__(self, secret: str):
        self._vault = Vault(secret)
        self._readers: dict[str, AgendaReader] = {}

    def of(self, session: Session, user_id: str) -> list[OpenAgenda]:
        query = select(Agenda).where(Agenda.owner_id == user_id).order_by(Agenda.id)
        return [OpenAgenda(agenda, self._reader(agenda)) for agenda in session.scalars(query)]

    def _reader(self, agenda: Agenda) -> AgendaReader | None:
        if agenda.id not in self._readers:
            access = self._vault.open(agenda.access)
            if access is None:
                logger.warning("agenda sealed with another PRAXIS_SESSION_SECRET")
                return None
            self._readers[agenda.id] = make_reader(agenda.kind, access)
        return self._readers[agenda.id]

    def connect(
        self, session: Session, user_id: str, kind: str, access: dict[str, Any]
    ) -> OpenAgenda:
        """Adds an agenda once it has been read; raises AgendaError otherwise."""
        reader = make_reader(kind, access)
        reader.check()
        agenda = Agenda(
            owner_id=user_id, kind=kind, name=reader.name, access=self._vault.seal(access)
        )
        session.add(agenda)
        session.flush()
        self._readers[agenda.id] = reader
        return OpenAgenda(agenda, reader)

    def disconnect(self, session: Session, agenda: Agenda) -> None:
        self._readers.pop(agenda.id, None)
        session.delete(agenda)


def read(
    readers: Sequence[AgendaReader], first: date, last: date, zone: ZoneInfo
) -> list[list[Appointment]]:
    """What each reader gives, all asked at the same time."""
    if len(readers) < 2:
        return [reader.between(first, last, zone) for reader in readers]
    with ThreadPoolExecutor(len(readers)) as pool:
        return list(pool.map(lambda reader: reader.between(first, last, zone), readers))


def install_appointments(app: FastAPI, signing_key: str) -> None:
    app.state.agendas = Agendas(signing_key)
