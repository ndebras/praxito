# Authentication

Praxito has one user: the owner's GitHub account. Code: `api/src/praxis/auth.py`.
The MCP server has its own OAuth 2.1 authorization server: see [mcp.md](mcp.md).

## Web app (API-02)

1. `GET /auth/login?next=/today` stores a random `state` in the session and redirects
   to GitHub (`allow_signup=false`).
2. GitHub sends the browser back to `GET /auth/callback?code=…&state=…`. Praxito checks
   the state (single use), exchanges the code, reads `GET https://api.github.com/user`
   and lets in only the ids of `PRAXIS_ALLOWED_GITHUB_IDS` (empty by default: nobody can sign in).
   The first sign-in creates the user, their settings and their Inbox.
3. The session is a signed cookie `praxis_session` (HttpOnly, SameSite=Lax, Secure
   outside local development, 30 days). `next` only accepts local paths.

`GET /api/v1/me` returns the user and the session's CSRF token. Every unsafe request
(POST, PATCH, DELETE…) must send it back in the `X-CSRF-Token` header; routes get the
signed-in user with the `current_actor` dependency, which also checks the token.
`POST /auth/logout` ends the session.

## Configuration

| Variable | Where | Notes |
| --- | --- | --- |
| `PRAXIS_GITHUB_CLIENT_ID`, `PRAXIS_GITHUB_CLIENT_SECRET` | SOPS secrets | OAuth app of the environment; sign-in answers 503 until set |
| `PRAXIS_SESSION_SECRET` | SOPS secrets | Signs the session cookie and the MCP consent requests, and encrypts the agendas connected in Settings and the links of iCal feeds (changing it means connecting the agendas again). Without it, a random key is used and sessions end at each restart |
| `PRAXIS_ALLOWED_GITHUB_IDS` | `/etc/praxis/<env>.conf` on the VPS | JSON list of GitHub user ids, e.g. `[1234567]`. Required to sign in; local development and tests use a placeholder account |
| `PRAXIS_BASE_URL` | `/etc/praxis/<env>.conf` on the VPS | Public URL, e.g. `https://tasks.example.com`. Required in dev and prod (the app refuses to start without it); `http://localhost:8000` otherwise |

One GitHub OAuth app per environment, owned by the owner's account, with the callback
`<PRAXIS_BASE_URL>/auth/callback`, e.g. `https://tasks.example.com/auth/callback`.

## Local development and tests

With `PRAXIS_ENVIRONMENT=local` or `test`, `POST /auth/test-login` signs in as the first
allowed account without GitHub and returns the CSRF token. The route does not exist in
dev or prod.

## API tokens

Besides the session, almost every `/api/v1` route accepts a personal API token as
`Authorization: Bearer praxis_…` (see `docs/api.md`). `praxis.auth.current_actor` checks
it first; such a request carries no cookie, so it needs no CSRF token. Routes that manage
tokens, connected agendas and iCal feeds use `web_actor`, which refuses token requests, and
`GET /api/v1/me` only reads the session.
