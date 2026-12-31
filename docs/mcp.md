# MCP server

Praxito exposes its business layer to Claude through the Model Context Protocol
(specification section 11), with the official Python SDK (`mcp` 2.x). Code:
`api/src/praxis/mcp/`. The server announces itself as `praxito` (title "Praxito").

## Transport (MCP-01)

Streamable HTTP at `/mcp`, inside the Praxito app: `<PRAXIS_BASE_URL>/mcp`, e.g.
`https://tasks.example.com/mcp`. The transport is stateless and answers in JSON, so
a restart or a deploy loses nothing.

Local stdio mode (MCP-03): `praxito-mcp`, run where `PRAXIS_DATABASE_URL` points to the
database. There is no OAuth there (whoever starts the process can already read the
database); it acts as the first allowed GitHub account, or `PRAXIS_MCP_GITHUB_ID`,
which must have signed in once. Changes are logged with origin `mcp`, client `stdio`.

## Authorization (MCP-11, MCP-12)

Praxito is its own OAuth 2.1 authorization server; GitHub only identifies the user.

| Endpoint | Role |
| --- | --- |
| `/.well-known/oauth-protected-resource/mcp` | RFC 9728 metadata of the MCP resource |
| `/.well-known/oauth-authorization-server` | RFC 8414 metadata |
| `POST /register` | Dynamic client registration (RFC 7591) |
| `GET /authorize` | Authorization code with PKCE (S256 only) |
| `GET/POST /oauth/consent` | Consent page (Praxito session needed, else GitHub sign-in) |
| `POST /token` | Code and refresh token exchange |
| `POST /revoke` | Revocation (RFC 7009) |

Flow: the client registers, sends the browser to `/authorize`, which redirects to the
consent page with the request signed in the URL (valid 10 minutes). Without a session,
the page sends the browser through GitHub sign-in first, so only the allowed account
can approve. The page names the client, the host it returns to, and the scopes; the
user can untick some. Approving issues a code (5 minutes, single use).

- Scopes: `tasks:read`, `tasks:write`, `tasks:delete`. Each tool checks its scope.
- Access tokens last 1 hour, refresh tokens 30 days and rotate at each use.
- Tokens are only issued for `{base_url}/mcp` (RFC 8707 `resource`); others are refused.
- Codes and tokens are random 256-bit strings stored as SHA-256 hashes
  (`oauth_tokens` table). Everything issued from one approval shares a grant id:
  revoking any token, or refreshing, ends the grant's previous tokens.
- **Settings › Connected apps** lists the grants in force and revokes them: the tokens of the client
  stop working at once. The API (`GET /api/v1/connections`, `DELETE /api/v1/connections/{id}`) answers a
  signed-in browser only. The last use shown is that of the last token issued, so right to the hour.
  Apps of the same name are told apart by where they connected from (`site`, the host of their redirect
  address) and by the date and time of the approval and of the last use.
- Registered clients are kept in `oauth_clients`; the client name is recorded as the
  `client` of every change in the activity log (origin `mcp`).

## Tools

Answers are a one-line summary followed by compact JSON (a task names its project and
section); empty fields are left out and
dates are in the user's zone. Business errors come back as tool errors naming the field
and the expected value.

| Tool | Scope | Notes |
| --- | --- | --- |
| `get_overview` | `tasks:read` | Overdue and today's tasks, deadlines past or within 7 days, Inbox count, projects |
| `find_tasks` | `tasks:read` | Open tasks by text (full-text index: words as prefixes, accents ignored), project (id or name), section, label, priority, `due` (today, overdue, upcoming, no_date) or date bounds; paginated |
| `get_task` | `tasks:read` | One task with its direct sub-tasks, reminders and comments |
| `find_comments` | `tasks:read` | Comments of a task, or of a project itself, with the names of their files; paginated |
| `find_projects` | `tasks:read` | Projects, archived ones on request |
| `find_sections` | `tasks:read` | Sections of a project or of all projects, archived ones on request |
| `find_labels` | `tasks:read` | Labels |
| `run_filter` | `tasks:read` | Runs a filter query or a saved filter (see `docs/filters.md`); one list per comma-separated part; an invalid query is refused with its cause and position; paginated |
| `find_filters` | `tasks:read` | Saved filters and their queries |
| `find_templates` | `tasks:read` | Project templates |
| `parse_quick_add` | `tasks:read` | How a quick add sentence is understood; creates nothing |
| `get_completed` | `tasks:read` | Completed tasks, most recent first, by day range and project; paginated |
| `get_productivity` | `tasks:read` | Tasks completed by day, week and project over the last weeks, and the Karma: points, level, goals, streaks; with a project, its progress and tasks at risk |
| `get_activity` | `tasks:read` | What changed, latest first, with origin (web, api, mcp…), client and the fields before and after; by task, object type, origin and days back; paginated |
| `add_tasks` | `tasks:write` | Quick add sentences or explicit fields (title, project, section, parent, priority, `due` phrase, labels, deadline, duration) |
| `update_tasks` | `tasks:write` | Only the given fields change; null clears one; `auto_reminder: false` turns off the automatic reminder of a task |
| `complete_tasks` | `tasks:write` | A recurring task moves to its next date |
| `reopen_tasks` | `tasks:write` | Reopens the parents too |
| `move_tasks` | `tasks:write` | To a project or section (an empty string leaves the section), under a task, or back to the top level |
| `reschedule_tasks` | `tasks:write` | New date (today by default); a recurring task keeps its series, and a task keeps its time unless the phrase gives one. `all_overdue` moves every overdue task |
| `add_reminder` | `tasks:write` | A reminder at a moment (`at`: "tomorrow 9:00") or `minutes_before` the task's time (see `docs/notifications.md`) |
| `postpone_reminder` | `tasks:write` | Puts a reminder off until a moment (`at`) or for some `minutes`; the task keeps its date |
| `add_comment` | `tasks:write` | A Markdown comment on a task or a project |
| `add_attachment` | `tasks:write` | A file on a task or a project, in a new comment: see [Files](#files) |
| `manage_project` | `tasks:write` | Create, update, archive or restore a project (3 levels) |
| `instantiate_template` | `tasks:write` | Creates a project from a template; `start` is a date phrase ("next monday"), today by default |
| `manage_section` | `tasks:write` | Create, rename, move, archive or restore a section |
| `manage_label` | `tasks:write` | Create or update a label |
| `manage_filter` | `tasks:write` | Save a filter query under a name, or change one; the query is checked first |
| `delete_tasks` | `tasks:delete` | Moves tasks to the trash (30 days); destructive |
| `delete_object` | `tasks:delete` | Deletes a project (with its tasks), a section (its tasks go to the trash), a label, a saved filter, a reminder or a comment for good; destructive |

Destructive tools carry `destructiveHint`, so claude.ai asks for confirmation before
calling them; their descriptions also tell Claude to confirm with the user.

Every task comes with its short reference (`ref`, `T-42`), the one the app shows; tools
accept it wherever a task id is expected, so "complete T-42" works at once.

Lists are paginated by cursor: at most 50 items per call, and `next_cursor` is set
while more remain.

Write tools take batches of up to 50 items. A batch is all or nothing: the first
failing item is named (`item 3: …; nothing was changed`). `due` takes a date phrase in
English or French ("tomorrow 15:00", "chaque 1er du mois"), read by the quick add
parser; a phrase that is not wholly a date is refused. Every write tool accepts an
`idempotency_key`: a retry with the same key within 24 hours returns the first answer
instead of applying the change again (`idempotency_keys` table).

### Files

`add_attachment` (`src/praxis/mcp/files.py`) takes the content of a text file (`text`) or of
another small file (`content_base64`). Claude has to write that content out, so it only suits
short files.

Without content, the answer holds an `upload_url`: `PUT <PRAXIS_BASE_URL>/mcp-upload/<token>`
with the bytes as the body (`curl -T photo.jpg <upload_url>`), up to 5 MB
(`PRAXIS_ATTACHMENT_MAX_MB`). The link is signed, works once within 15 minutes, only adds
that one file to that one task or project, and needs no other credentials. Claude needs a
shell that can reach the server: Claude Code, or claude.ai with code execution and the
server's domain in its allowed domains. There is no link over stdio.

The type of the file comes from its extension.

## Journal and rate limit (MCP-13)

Every tool call is written to `mcp_calls` once it ends, in its own transaction: user,
client name, tool, arguments (compact JSON cut at 2,000 characters), success or error
message, duration (the content of an attached file is left out). Calls refused before the tool runs (unknown tool, invalid arguments,
rate limit) are logged too; calls without a valid token are not (they never reach the
tool layer). `praxis.mcp.journal.install()` wraps the server's `call_tool`.

A user gets at most 120 calls a minute (sliding window, counted in the process, so per
environment); past that a call is refused with the number of seconds to wait. The web
app shows the journal under Activity › MCP calls (`GET /api/v1/mcp-calls`).

## Resources and prompts (MCP-04, MCP-05)

| Resource | Content (JSON) |
| --- | --- |
| `praxis://today` | Overdue and today's open tasks, smart-sorted |
| `praxis://upcoming` | Open tasks of the next 7 days |
| `praxis://project/{id}` | A project and its open tasks, in manual order |
| `praxis://filter/{id}` | A saved filter, its query and the tasks it finds |

Prompts: `plan_my_day` (Plan my day), `weekly_review` (Weekly review), `triage_inbox`
(Triage the Inbox). Each one tells Claude which tools to call and to ask before
changing anything.

## Connecting claude.ai

Settings → Connectors → Add custom connector, URL `https://tasks.example.com/mcp` (your `PRAXIS_BASE_URL` followed by `/mcp`)
(no client id or secret: Praxito registers claude.ai dynamically). claude.ai opens the
consent page; sign in with GitHub if asked, then allow.
