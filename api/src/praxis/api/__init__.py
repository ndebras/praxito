"""REST API v1 (API-01): thin routes over the business layer."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from praxis.api import (
    account,
    activity,
    appointments,
    attachments,
    comments,
    feeds,
    filters,
    karma,
    labels,
    links,
    offline,
    productivity,
    projects,
    quick_add,
    reminders,
    sections,
    tasks,
    templates,
    vacation,
    views,
)
from praxis.domain.errors import DomainError, NotFoundError
from praxis.filters import FilterError


def error_body(error: DomainError) -> dict[str, object]:
    body: dict[str, object] = {
        "message": error.message,
        "field": error.field,
        "expected": error.expected,
    }
    if isinstance(error, FilterError):  # where to underline the query
        body |= {"position": error.position, "length": error.length}
    return {"error": body}


async def domain_error_handler(_request: Request, error: Exception) -> JSONResponse:
    assert isinstance(error, DomainError)  # noqa: S101 (registered for DomainError only)
    status = 404 if isinstance(error, NotFoundError) else 422
    return JSONResponse(error_body(error), status_code=status)


def install_api(app: FastAPI) -> None:
    app.add_exception_handler(DomainError, domain_error_handler)
    for module in (
        projects,
        sections,
        templates,
        labels,
        filters,
        tasks,
        quick_add,
        views,
        appointments,
        feeds,
        activity,
        productivity,
        karma,
        vacation,
        account,
        reminders,
        comments,
        attachments,
        links,
        offline,
    ):
        app.include_router(module.router, prefix="/api/v1")
