# REST API v1

JSON over HTTPS, documented in OpenAPI 3.1 at `/docs` (schema: `/openapi.json`). Routes
are thin: every rule lives in `praxis.domain` (see `docs/database.md`).

## Authentication

Web sessions (see `docs/auth.md`): sign in with GitHub, then send the CSRF token from
`GET /api/v1/me` in `X-CSRF-Token` on every unsafe request. Scripts use a personal API
token instead.

## Personal API tokens (API-02)

Scripts and other apps send `Authorization: Bearer praxis_…` instead of the session
cookie; no CSRF token is needed then. A token is created in the web app (Settings) or
with `POST /api/v1/tokens` from a signed-in session: `{name, can_write, days}`; its
value is in that answer only, and only its SHA-256 is stored. A read-only token gets 403
on any write; a revoked or expired one gets 401. Changes made with a token appear in the
activity log with origin `api` (`cli` for the [`praxito` command](cli.md), which sends
`X-Praxito-Client: cli`) and the token's name. A token cannot manage tokens.

## Errors

| Status | When | Body |
| --- | --- | --- |
| 401 | not signed in | `{"detail": "sign in first"}` |
| 403 | bad CSRF token | `{"detail": "..."}` |
| 404 | unknown object, or another user's | `{"error": {"message", "field", "expected"}}` |
| 422 | business rule or invalid body | `{"error": {...}}` (rules), FastAPI's `detail` list (body shape) |

A refused filter query (field `query`) also gives `position` (0-based) and `length` of
the faulty part.

## Routes

| Route | Purpose |
| --- | --- |
| `GET /health` | Status, environment and version (the deployed commit), without sign-in |
| `GET /api/v1/me` | The signed-in user, their settings and the CSRF token (web session only) |
| `PATCH /api/v1/settings/reminders` | `{auto_reminder_minutes, reminder_email}` (see `docs/notifications.md`) |
| `GET/POST /api/v1/projects`, `GET/PATCH/DELETE /api/v1/projects/{id}` | Projects (`?include_archived=true`) |
| `POST /api/v1/projects/{id}/move` | `{index}`: new position among the projects of the same parent, which are renumbered; the Inbox and archived projects do not count |
| `POST /api/v1/projects/{id}/archive`, `/unarchive` | Archive or restore with sub-projects |
| `GET /api/v1/projects/{id}/tasks` | Open tasks of a project, manual order |
| `GET/POST /api/v1/sections`, `PATCH/DELETE /api/v1/sections/{id}` | Sections (ORG-03); list with `?project_id=` and `?include_archived=true`; DELETE sends the section's tasks to the trash (they come back without a section) |
| `POST /api/v1/sections/{id}/move`, `/archive`, `/unarchive` | `{index}`: new position among the project's sections; an archived section hides its tasks from the project view |
| `GET/POST /api/v1/labels`, `PATCH/DELETE /api/v1/labels/{id}` | Labels; a new name is carried into the saved filters that use the label |
| `GET/POST /api/v1/filters`, `GET/PATCH/DELETE /api/v1/filters/{id}` | Saved filters (FIL-02): `name`, `query`, `color`; a query that cannot run is refused |
| `GET /api/v1/views/filter?query=` | Runs a filter query (see `docs/filters.md`): `[{query, tasks}]`, one group per comma-separated part |
| `GET /api/v1/search?q=&limit=50` | Full-text search of titles and descriptions, open tasks first, then of comments (FIL-04) |
| `GET/POST /api/v1/tasks/{id}/comments`, `GET/POST /api/v1/projects/{id}/comments` | Comments (ORG-08), oldest first: `{content, attachment_ids}`, the content in Markdown, at most 15,000 characters; it may be empty with files. Those of a project are on the project itself, not on its tasks |
| `PATCH/DELETE /api/v1/comments/{id}`, `POST /api/v1/comments/{id}/restore` | Edit, delete, and restore within 30 days. `attachment_ids`, when sent, replaces the files of the comment |
| `POST /api/v1/attachments?name=` | Uploads a file (ORG-09): its bytes as the body, its type in `Content-Type`, at most 5 MB (`PRAXIS_ATTACHMENT_MAX_MB`). Give its id to a comment (at most 10 files each) within a day, or it goes |
| `GET /api/v1/attachments/{id}` | The file, for its owner only. Images are shown by the browser unless `?download=true`; everything else is downloaded, as it could run scripts |
| `POST /api/v1/tasks`, `GET/PATCH/DELETE /api/v1/tasks/{id}` | Tasks; a new task goes last in its list unless `child_order` is given; DELETE moves to the trash |
| `POST /api/v1/tasks/batch` | Many tasks at once (ORG-10), all or nothing, at most 1000: `{operations: [{task_id, action, changes, add_labels, remove_labels}]}`, `action` being `update` (default), `complete`, `complete_and_reset` (a recurring task whose done sub-tasks reopen), `reopen`, `delete` or `restore`. Answers `{undo: [...]}`, the operations that put everything back |
| `POST /api/v1/tasks/{id}/complete`, `/reopen` | Complete (with sub-tasks), reopen (with parents). A recurring task moves to its next date instead; `?reset_subtasks=true` reopens its done sub-tasks (see `docs/recurrence.md`) |
| `POST /api/v1/tasks/{id}/move` | `{parent_id, index, project_id?, section_id?}`: new parent (null for the top level), section (null for none) and position among the new siblings, which are renumbered (drag and drop); sub-tasks follow |
| `POST /api/v1/tasks/{id}/restore` | Take a task out of the trash, with the sub-tasks deleted along with it; back at the top level if its parent is still in the trash |
| `POST /api/v1/quick-add/parse`, `POST /api/v1/quick-add` | Quick add: preview a sentence, or create its task (see `docs/quickadd.md`) |
| `POST /api/v1/quick-add/many` | `{items: [{text, indent}], project_id?, section_id?, due_date?}`: one task per line (multi-line paste, SAI-04), all or nothing, at most 200; a line indented more than the one above becomes its sub-task |
| `GET /api/v1/views/inbox` | Open Inbox tasks, manual order; `?include_completed=true` adds the completed ones (also on project tasks) |
| `GET /api/v1/views/today?day=YYYY-MM-DD` | `overdue` and `today` lists, smart sort (VUE-05), each followed by the open undated sub-tasks of its tasks; `completed` (done that day) with `?include_completed=true` |
| `GET /api/v1/views/upcoming?start=&days=14` | Open tasks day by day (every day of the range listed, 1 to 92 days), smart sort; `overdue` first when the range starts today |
| `GET /api/v1/views/calendar?start=&days=7` | Tasks placed on their day in the user's zone, 1 to 92 days: `tasks` once each, and `entries` (`task_id`, `day`, `time`, `projected`, `deadline`). `project_id` or `query` (a filter) limits it. A recurring task also gives its next dates, `projected`, as if it were done on time; a deadline gives an entry with `deadline`; `?include_completed=true` adds completed tasks |
| `GET /api/v1/views/unscheduled` | Open tasks without a time (VUE-04), smart sort: dated ones, then those without a date; `project_id` or `query` limits it |
| `GET /api/v1/appointments?start=&days=7` | Appointments of the connected agendas (PLA-09), read-only: `configured`, `failed` (names of the agendas that did not answer, shown from their last copy), `appointments`; `start` and `end` (excluded) are dates when `all_day` |
| `GET/POST /api/v1/settings/agendas`, `DELETE /api/v1/settings/agendas/{id}` | Connected agendas (web session only): `POST {kind: "ics", url}` or `{kind: "exchange", server, email, password}` reads the agenda, then keeps its access encrypted; it is never sent back |
| `GET/POST /api/v1/settings/feeds`, `PATCH/DELETE /api/v1/settings/feeds/{id}` | iCal feeds (PLA-08, web session only): `{project_id}` or `{filter_id}`, or neither for every task, and `whole_days`; the answer gives the secret `url`. `DELETE` revokes it |
| `GET /ical/{token}.ics` | The feed itself, without sign-in: 404 once revoked |
| `POST /api/v1/views/today/reschedule-overdue` | Moves every overdue open task to today, keeping its time; a recurring task keeps its series (PLA-05) |
| `GET /api/v1/views/deadlines?within_days=7` | Open tasks whose deadline is past or within the given days, soonest first (PLA-03) |
| `GET /api/v1/views/completed?start=&days=7&project_id=` | Tasks completed over `days` days (1 to 366) ending today, or from `start`; latest first (SUI-02) |
| `GET /api/v1/productivity?weeks=4` | Tasks completed by `days`, `weeks` (from Monday, this one included) and `projects` (SUI-04), from the activity log: each completion of a recurring task counts, one that was undone does not, deleted tasks still do |
| `GET /api/v1/karma` | Points, level, goals, streaks and the points of the last 7 days (SUI-03); the scale is in [web.md](web.md#karma) |
| `PUT /api/v1/settings/goals` | `{daily, weekly, days_off}`: tasks per day and per week (0: no goal) and days off, 1 (Monday) to 7; from today on |
| `GET/PUT/DELETE /api/v1/vacation`, `POST /api/v1/vacation/reviewed` | Vacation mode (PLA-10): `{start, end}`, `end` null until stopped; `DELETE` ends it today or drops the one planned. `current` is the one in progress or planned, `back` the tasks that were due during the last one, until rescheduled or `reviewed` |
| `GET /api/v1/projects/{id}/insights` | Of one project (SUI-05): `completed`, `total` and `percent`, tasks `at_risk` (overdue, or a deadline past or within 48 hours), completions `this_week` and `last_week` |
| `GET/POST /api/v1/templates`, `PATCH/DELETE /api/v1/templates/{id}` | Project templates (ORG-09): `POST {project_id, name, include_completed}` saves a project, `PATCH {name}` renames |
| `PUT /api/v1/templates/{id}/content` | `{project_id, include_completed}`: saves a project over a template, which keeps its name |
| `POST /api/v1/templates/{id}/instantiate` | `{name, start_date}`, both optional: creates a project; the template's earliest date falls on `start_date` (today by default). Answers with the project |
| `GET /api/v1/templates/{id}/export`, `POST /api/v1/templates/import` | The template as a JSON document (SAI-07), days being numbers from the start (`due_day`, `deadline_day`); an invalid document is refused with the place of the error, a name already taken gets a number |
| `GET /api/v1/activity` | Activity log, latest first (SUI-01): `object_type`, `object_id`, `origin`, `since`, `until`, `limit` (≤ 500), `before_id` (last id of the previous page). Each event gives `origin`, `client`, `title` and the changed fields `before` and `after` |
| `GET/POST /api/v1/tokens`, `DELETE /api/v1/tokens/{id}` | Personal API tokens (web session only): list, create (value shown once), revoke |
| `GET /api/v1/connections`, `DELETE /api/v1/connections/{id}` | Apps connected through MCP, such as Claude (web session only, MCP-11): list (`client`, `site`, `scopes`, `created_at`, `renewed_at`), revoke |
| `GET /api/v1/sync?since=&completed=` | Incremental sync (API-03), see [below](#incremental-sync) |
| `POST /api/v1/offline/changes` | Changes made without the network, applied once each, see [offline.md](offline.md) |
| `GET /api/v1/export?format=json\|csv` | Export (API-07): everything as one JSON file, or the tasks as CSV (UTF-8 with BOM, one row per task, labels space-separated), as a download |
| `GET /api/v1/mcp-calls?before_id=&limit=100` | Journal of MCP tool calls (MCP-13), latest first |
| `GET/POST /api/v1/tasks/{id}/reminders`, `PATCH/DELETE /api/v1/reminders/{id}` | Reminders (PLA-06): `{minutes_before}` or `{remind_at}`, at most 10 per task |
| `POST /api/v1/tasks/{id}/reminders/postpone` | Puts a reminder off (see `docs/notifications.md`) |
| `GET /api/v1/push/config`, `POST /api/v1/push/subscriptions`, `/push/unsubscribe`, `/push/test` | Web Push devices and test notification (see `docs/notifications.md`) |
| `POST /api/v1/links/title` | `{url}`: the title of a public web page (SAI-06), null when it cannot be read (see below) |
| `GET /api/v1/views/trash` | Deleted tasks, latest first (`deleted_at` set); sub-tasks deleted with their parent are left out |

A task's `section_id` must be a section of its project: setting it also sets the project,
and moving a task to another project takes it out of its section. Sub-tasks always share
their parent's project and section. Task lists (views, project tasks, `GET /tasks/{id}`)
give `subtasks: {completed, total}` for tasks with direct sub-tasks (ORG-04). Sub-tasks
in lists also give `parent_content`, the title of their parent. `comment_count` is the
number of comments of the task.

`ref` is the short reference of a task, such as `T-42`: a number that grows with each new
task of the user and is never given twice. It is accepted wherever a task id is, in any case
and with or without the dash (`t42`), and by the search.

PATCH changes only the fields sent; `null` clears a nullable field (date, time,
recurrence, deadline, duration, parent…). Tasks take label **names**: missing labels are
created. Times are local `HH:MM`; `due_timezone` set means a fixed time in that zone,
null a floating time.

The smart sort orders by day and time in the user's zone (tasks with a time first),
then priority, deadline, manual order and creation date.

## Incremental sync

`GET /api/v1/sync` gives everything a client needs to keep a copy (`src/praxis/domain/sync.py`).

- Without `since`: every project, section, label, filter, template, comment and task, open and
  completed (`full: true`). It replaces the whole copy.
- With the `cursor` of the previous answer: only what changed since, and `deleted: [{type, id}]`,
  trash included. What changes along with something else is there too: the sub-tasks of a moved task,
  the tasks renumbered around it, the parents whose `subtasks` or `comment_count` changed, the tasks of a
  renamed label, the comments of a task back from the trash.
- `completed=false`, for a copy of what is still to do: no template, no completed task nor its
  comments. A task that gets completed is then in `deleted`, and comes back once reopened.

To apply an answer: first the deletions, then replace or add each object by its id. Two deletions carry
others that are **not** listed: with a project go its sections, tasks and comments, with a task its
comments; a label leaves every task that shows its name. An object may come twice, as the last ten
seconds are always sent again. Reminders and settings are not part of it.

`tests/test_sync.py` keeps such a copy through every kind of change and compares it with a full one.

## Titles of links

`POST /api/v1/links/title` (`src/praxis/links.py`) makes the server read an address that
someone gives it, so it is kept out of its own network: only `http` and `https` on ports 80 and 443,
only hosts whose every address is public, and the connection goes to the address that was checked.
Redirects (5 at most) are checked in the same way. It reads 1 MB at most, within about 5 seconds, and
only the title comes back, 200 characters at most. A page that redirects to a sign-in page
has no title. The addresses are not logged.
