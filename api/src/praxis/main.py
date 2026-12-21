"""FastAPI application entry point."""

from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import FileResponse
from starlette.middleware.base import RequestResponseEndpoint

from praxis.api import install_api
from praxis.appointments import install_appointments
from praxis.auth import install_auth
from praxis.ical import install_ical
from praxis.legal import install_legal
from praxis.mcp.server import install_mcp
from praxis.settings import get_settings
from praxis.vault import Vault
from praxis.worker import install_worker

SECURITY_HEADERS = {
    "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
}


def create_app() -> FastAPI:
    settings = get_settings()
    settings.require_base_url()
    app = FastAPI(title="Praxito", version=settings.version, docs_url="/docs")

    @app.middleware("http")
    async def security_headers(request: Request, call_next: RequestResponseEndpoint) -> Response:
        response = await call_next(request)
        response.headers.update(SECURITY_HEADERS)
        return response

    @app.get("/health", tags=["ops"])
    def health() -> dict[str, str]:
        """Liveness probe used by the deploy script and Uptime Kuma."""
        return {
            "status": "ok",
            "environment": settings.environment,
            "version": settings.version,
        }

    signing_key = install_auth(app, settings)
    install_api(app)
    app.state.vault = Vault(signing_key)
    install_appointments(app, app.state.vault)
    install_ical(app, settings)
    install_mcp(app, settings, signing_key)
    install_legal(app)
    install_worker(app, settings)

    # Keep last: the web catch-all route must come after every API route.
    if settings.web_dir is not None:
        mount_web(app, settings.web_dir)

    return app


IMMUTABLE = "public, max-age=31536000, immutable"


def mount_web(app: FastAPI, web_dir: Path) -> None:
    """Serve the built React app; unknown paths fall back to index.html (SPA routing)."""
    root = web_dir.resolve()
    index = root / "index.html"

    @app.get("/{path:path}", include_in_schema=False)
    def web(path: str) -> FileResponse:
        candidate = (root / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(root):
            # Built files carry a hash in their name: a phone keeps them between
            # launches instead of asking again. Others (sw.js, manifest) are checked.
            cache = IMMUTABLE if path.startswith("assets/") else "no-cache"
            return FileResponse(candidate, headers={"Cache-Control": cache})
        return FileResponse(index, headers={"Cache-Control": "no-cache"})


app = create_app()
