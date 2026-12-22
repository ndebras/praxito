"""The MCP server, served over Streamable HTTP at /mcp inside the Praxito app (MCP-01).

The SDK builds a Starlette app holding /mcp, the OAuth endpoints and their metadata.
Each of its paths is routed from the FastAPI app to that Starlette app, which keeps
its own bearer-token middleware. The transport is stateless and answers in JSON:
nothing is lost when the service restarts, and no server-sent events are needed.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions, RevocationOptions
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.routing import Route

from praxis.mcp import consent, context, files, journal, oauth, tools
from praxis.settings import Settings

INSTRUCTIONS = """Praxito is the user's personal task manager.
To add tasks, call add_tasks at once with quick add sentences ("Call Bob tomorrow
15:00 #Work p1 @phone"): projects, labels, dates and priorities are understood there,
so no other call is needed first. For questions about the agenda, start with
get_overview. Dates are in the user's time zone (Europe/Brussels by default); weeks
start on Monday. Priorities go from p1 (most urgent) to p4 (none). Each task has a short
reference such as T-42, shown in the app: use it to name tasks to the user; it is accepted
wherever a task id is."""


def build_server(settings: Settings, provider: oauth.PraxisOAuthProvider | None) -> MCPServer:
    """The server with its tools, resources and prompts; without a provider, no OAuth
    (local stdio mode)."""
    base = settings.base_url.rstrip("/")
    auth = (
        None
        if provider is None
        else AuthSettings(
            issuer_url=base,  # type: ignore[arg-type]
            resource_server_url=f"{base}/mcp",  # type: ignore[arg-type]
            service_documentation_url=None,
            client_registration_options=ClientRegistrationOptions(
                enabled=True, valid_scopes=oauth.SCOPES, default_scopes=oauth.SCOPES
            ),
            revocation_options=RevocationOptions(enabled=True),
            scopes_supported=oauth.SCOPES,
            # Every token is issued for {base}/mcp; anything else is refused.
            validate_token_resource=True,
        )
    )
    server = MCPServer(
        name="praxito",
        title="Praxito",
        instructions=INSTRUCTIONS,
        version=settings.version,
        auth_server_provider=provider,
        auth=auth,
        log_level=None,
    )
    tools.register(server)
    context.register(server)
    journal.install(server)
    return server


def install_mcp(app: FastAPI, settings: Settings, signing_key: str) -> None:
    provider = oauth.PraxisOAuthProvider(settings.base_url, signing_key)
    app.state.mcp_oauth = provider
    app.state.mcp_uploads = files.UploadLinks(settings.base_url, signing_key)
    files.use_links(app.state.mcp_uploads)
    server = build_server(settings, provider)
    mcp_app = server.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        # Every call carries a bearer token, so DNS rebinding gains an attacker nothing;
        # the public host name is checked by Apache.
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )
    for route in mcp_app.routes:
        if isinstance(route, Route):
            app.router.routes.append(Route(route.path, endpoint=mcp_app, methods=None))
    app.include_router(consent.router)
    app.include_router(files.router)

    previous = app.router.lifespan_context

    @asynccontextmanager
    async def lifespan(app_: FastAPI) -> AsyncIterator[None]:
        async with server.session_manager.run(), previous(app_):
            yield

    app.router.lifespan_context = lifespan
