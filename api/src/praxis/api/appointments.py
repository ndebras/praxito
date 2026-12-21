from datetime import date, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, ConfigDict, Field, SecretStr

from praxis.api.deps import CurrentActor, Db
from praxis.appointments import AgendaError, Agendas, OpenAgenda, read
from praxis.auth import web_actor
from praxis.domain import views
from praxis.domain.actor import Actor
from praxis.domain.errors import InvalidError, NotFoundError

router = APIRouter(tags=["views"])
WebActor = Annotated[Actor, Depends(web_actor)]
MAX_AGENDAS = 10


def _agendas(request: Request) -> Agendas:
    agendas: Agendas = request.app.state.agendas
    return agendas


AllAgendas = Annotated[Agendas, Depends(_agendas)]


class AppointmentOut(BaseModel):
    id: str
    agenda: str = Field(description="The name of its agenda")
    title: str
    location: str
    start: datetime | date = Field(description="A date when it lasts whole days")
    end: datetime | date = Field(description="Excluded: the day after the last whole day")
    all_day: bool


class AppointmentsOut(BaseModel):
    configured: bool = Field(description="Whether an agenda is connected in Settings")
    failed: list[str] = Field(
        description="Names of the agendas that did not answer: their last copy is used"
    )
    appointments: list[AppointmentOut]


class IcsAgendaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["ics"]
    url: str = Field(
        max_length=2000,
        pattern=r"^(https|webcal)://[^\s/]+/\S*$",
        description="The published ICS link of the agenda",
    )


class ExchangeAgendaIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Literal["exchange"]
    server: str = Field(
        max_length=253,
        pattern=r"^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$",
        description="Host name of the Exchange server, without https://",
    )
    email: str = Field(max_length=320, pattern=r"^[^@\s]+@[^@\s]+$")
    password: SecretStr = Field(min_length=1, max_length=500)


class AgendaOut(BaseModel):
    """The link or the password itself is never sent back."""

    id: str
    kind: Literal["ics", "exchange"]
    name: str
    status: Literal["ok", "failed", "locked"] = Field(
        description="locked: its access can no longer be decrypted, connect it again"
    )


def _out(found: OpenAgenda) -> AgendaOut:
    state = "locked" if found.reader is None else "failed" if found.reader.failed else "ok"
    return AgendaOut.model_validate(
        {
            "id": found.agenda.id,
            "kind": found.agenda.kind,
            "name": found.agenda.name,
            "status": state,
        }
    )


@router.get("/appointments")
def appointments(
    agendas: AllAgendas,
    actor: CurrentActor,
    db: Db,
    start: date,
    days: int = Query(7, ge=1, le=92),
) -> AppointmentsOut:
    """Appointments of the connected agendas from `start`, read-only (PLA-09)."""
    connected = [(a.agenda.id, a.agenda.name, a.reader) for a in agendas.of(db, actor.user_id)]
    zone = views.user_zone(db, actor)
    # An agenda can take seconds to answer: do not keep the database meanwhile.
    db.rollback()
    usable = [(key, name, reader) for key, name, reader in connected if reader is not None]
    last = start + timedelta(days=days - 1)
    found = [
        AppointmentOut(
            id=f"{key}:{item.id}",
            agenda=name,
            title=item.title,
            location=item.location,
            start=item.start,
            end=item.end,
            all_day=item.all_day,
        )
        for (key, name, _), items in zip(
            usable, read([reader for _, _, reader in usable], start, last, zone), strict=True
        )
        for item in items
    ]
    return AppointmentsOut(
        configured=bool(connected),
        failed=[name for _, name, reader in connected if reader is None or reader.failed],
        appointments=sorted(found, key=lambda a: (not a.all_day, str(a.start), a.title)),
    )


@router.get("/settings/agendas")
def list_agendas(agendas: AllAgendas, actor: WebActor, db: Db) -> list[AgendaOut]:
    return [_out(found) for found in agendas.of(db, actor.user_id)]


@router.post("/settings/agendas", status_code=status.HTTP_201_CREATED)
def connect_agenda(
    body: Annotated[IcsAgendaIn | ExchangeAgendaIn, Field(discriminator="kind")],
    agendas: AllAgendas,
    actor: WebActor,
    db: Db,
) -> AgendaOut:
    """Connects an agenda whose appointments show on the calendar, after reading it once.
    Its link or password is kept encrypted."""
    if len(agendas.of(db, actor.user_id)) >= MAX_AGENDAS:
        raise InvalidError(f"At most {MAX_AGENDAS} agendas can be connected.")
    if body.kind == "ics":
        access = {"url": body.url}
    else:
        access = {
            "server": body.server,
            "email": body.email,
            "password": body.password.get_secret_value(),
        }
    db.rollback()
    try:
        found = agendas.connect(db, actor.user_id, body.kind, access)
    except AgendaError as error:
        raise InvalidError(f"This agenda could not be read: {error}.") from error
    db.commit()
    return _out(found)


@router.delete("/settings/agendas/{agenda_id}", status_code=status.HTTP_204_NO_CONTENT)
def disconnect_agenda(agenda_id: str, agendas: AllAgendas, actor: WebActor, db: Db) -> None:
    for found in agendas.of(db, actor.user_id):
        if found.agenda.id == agenda_id:
            agendas.disconnect(db, found.agenda)
            db.commit()
            return
    raise NotFoundError("agenda not found")
