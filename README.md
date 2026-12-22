<p align="center">
  <img src="web/public/icon.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Praxito ToDo List</h1>

<p align="center">
  A self-hosted personal task manager that you can drive from Claude.<br>
  Quick add in plain English or French, recurring tasks, filters, reminders, and a
  built-in MCP server.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/python-3.12-blue.svg" alt="Python 3.12">
  <img src="https://img.shields.io/badge/react-19-blue.svg" alt="React 19">
</p>

---

Praxito is a task manager with the scope of a paid to-do app, built to run on your own
server for one person. Everything you can do in the web app, Claude can do too: plan
your day, triage the Inbox, or add ten tasks from an email, through the Model Context
Protocol.

## Features

**Capture fast**
- Quick add understands whole sentences, in English and French:
  `Pay the rent every 1st of the month p2 #Home` gives a P2 task in project Home that
  repeats monthly. Dates, times, priorities, projects, sections, labels, deadlines and
  durations all fit in one line.
- Paste several lines to create several tasks, or a web address to get a link with the
  title of its page.
- Descriptions and comments have a small text editor (bold, links, titles, lists,
  checkboxes) and are kept in Markdown.

**Organize**
- Inbox, projects, sections, sub-tasks with a progress counter, labels, four priorities.
- Recurring tasks with a rich grammar (`every other week`, `every last friday`,
  `tous les lundis`), from the due date or from completion (`every! 2 weeks`).
- Comments on tasks and projects, with attached files.
- Project templates: save a project, create it again from a start date, share it as a file.
- Bulk actions on several tasks, drag and drop, undo, and a trash you can restore from.
- A short reference on each task (`T-42`), to find it or name it to Claude.

**See and plan**
- Today, Upcoming (two weeks at a glance, overdue first), deadlines, durations, one-click
  rescheduling.
- Each view as a list, a table with sortable columns, a board or a calendar, with a bar to
  sort, group and filter it.
- Kanban boards by section, priority, date or label: cards move by drag and drop, columns
  can be hidden.
- A calendar by day, week or month: drag tasks to plan them, stretch them to set their
  duration, next to the appointments of your other agendas (iCal links, Exchange).
- iCal feeds, to see the tasks of a project or a filter in any calendar app.
- A filter language (`today & p1`, `#Work & @calls`, `overdue | no date`), saved
  filters and full-text search.

**Get reminded**
- Reminders by Web Push on desktop, Android and iPhone (installable PWA), or by email.
- An automatic reminder before every task with a time, 30 minutes by default.
- Vacation mode: no reminders, streaks kept, and the tasks missed rescheduled on return.

**Follow your progress**
- What was completed by day, week and project; progress and tasks at risk of each project.
- Karma: points, levels, daily and weekly goals, streaks.

**Work with Claude**
- A built-in MCP server with OAuth 2.1: add it to claude.ai as a custom connector and
  Claude can read, create, update and complete tasks, with your consent per scope.
- Ready-made prompts: *Plan my day*, *Weekly review*, *Triage the Inbox*.
- Every change made through Claude is recorded in the activity log.

**Script it, and own your data**
- A `praxito` command to add, list and complete tasks from a terminal.
- REST API with personal API tokens, JSON and CSV export, activity log.
- SQLite database, nightly backups to Google Drive (attached files included), one-command
  restore.
- European defaults: weeks start on Monday, 24-hour clock, day/month dates.

## How it works

| Part | Stack |
| --- | --- |
| `api/` | Python 3.12, FastAPI, SQLAlchemy 2, Alembic, SQLite, managed with `uv` |
| `web/` | React 19, Vite, TypeScript, MUI, TanStack Query, served by the API |
| `cli/` | The `praxito` command: one Python file, standard library only |
| MCP | Official Python SDK, Streamable HTTP at `/mcp`, or stdio with `praxito-mcp` |
| `deploy/` | Release archive, SOPS-encrypted secrets, systemd units, Apache example |

One process serves the web app, the REST API and the MCP server. Sign-in goes through
GitHub and is limited to the accounts you allow. No Docker: a release is an archive of
wheels and the built web app, installed in a virtualenv and run by systemd.

The app was first called Praxis, so technical names (Python package `praxis`, `PRAXIS_*`
settings, systemd units) still use that name.

## Try it locally

You need [uv](https://docs.astral.sh/uv/) and Node.js 22 or later.

```sh
# API on http://localhost:8000 (SQLite file api/praxis.db)
cd api && uv sync
uv run alembic upgrade head
uv run uvicorn praxis.main:app --reload

# Web app on http://localhost:5173 (proxies /api, /auth, /ical, /mcp and /health to the API)
cd web && npm ci && npm run dev
```

Locally (`PRAXIS_ENVIRONMENT=local`, the default), `POST /auth/test-login` signs you in
without GitHub.

## Host your own

Praxito runs on a small Linux server behind Apache (or any HTTPS reverse proxy). The full
procedure is in [docs/ci-cd.md](docs/ci-cd.md); in short:

1. Run `deploy/vps/bootstrap.sh` as root on the server, then set `PRAXIS_BASE_URL`
   (your public URL, such as `https://tasks.example.com`) in `/etc/praxis/<env>.conf`.
2. Create a GitHub OAuth app with the callback `<PRAXIS_BASE_URL>/auth/callback`, and put
   its keys and the other runtime secrets of
   [deploy/secrets.example.env](deploy/secrets.example.env) in a SOPS-encrypted file
   ([docs/secrets.md](docs/secrets.md)).
3. Set `PRAXIS_ALLOWED_GITHUB_IDS` to your GitHub user id.
4. Deploy a release archive with GitHub Actions (`deploy-dev.yml`, `deploy-prod.yml`) or
   by hand with `praxito-deploy`.
5. In claude.ai, add a custom connector with the URL `<PRAXIS_BASE_URL>/mcp`.

## Documentation

| Topic | Document |
| --- | --- |
| CI, release archive, deployment, rollback, server setup | [docs/ci-cd.md](docs/ci-cd.md) |
| Secrets (SOPS + age), rotation | [docs/secrets.md](docs/secrets.md) |
| Database conventions, migrations | [docs/database.md](docs/database.md) |
| GitHub sign-in, sessions, CSRF | [docs/auth.md](docs/auth.md) |
| REST API v1 | [docs/api.md](docs/api.md) |
| Command line (`praxito`) | [docs/cli.md](docs/cli.md) |
| Quick add grammar | [docs/quickadd.md](docs/quickadd.md) |
| Recurrences | [docs/recurrence.md](docs/recurrence.md) |
| Filters, saved filters, full-text search | [docs/filters.md](docs/filters.md) |
| Reminders, Web Push, email, background worker | [docs/notifications.md](docs/notifications.md) |
| Performance benchmark and results | [docs/performance.md](docs/performance.md) |
| Web app | [docs/web.md](docs/web.md) |
| MCP server, OAuth, tools, connecting claude.ai | [docs/mcp.md](docs/mcp.md) |
| Backups to Google Drive, restore | [docs/backups.md](docs/backups.md) |
| Supervision: Uptime Kuma, external check | [docs/supervision.md](docs/supervision.md) |
| Rules for AI assistants working on the code | [CLAUDE.md](CLAUDE.md) |

## Status

Version 1.4 is in daily use by its author; version 1.5 is complete on `main` and not
released yet. It is a personal project: it is built for one
user per installation, and new features follow the author's needs.

| Version | Content |
| --- | --- |
| 1.0 | Sign-in, data model, REST API, quick add, recurrences, web app and PWA, MCP server, backups |
| 1.1 | Sections, deadlines and durations, Upcoming, view options, filter language and search, activity log, API tokens, export, reminders and notifications, performance work |
| 1.2 | Boards, view bar, bulk actions, comments and attached files, short references, automatic reminders, email choice, supervision |
| 1.3 | Calendar, appointments of other agendas, iCal feeds, table view |
| 1.4 | Productivity, Karma, project insights, vacation mode |
| 1.5 | Text editor for descriptions and comments, titles of pasted links, project templates, `praxito` command |

## Contributing

Issues and pull requests are welcome. Before opening a pull request, run the main
checks of CI ([docs/ci-cd.md](docs/ci-cd.md) lists them all):

```sh
cd api && uv sync && uv run ruff check . ../cli && uv run ruff format --check . ../cli && uv run mypy && uv run pytest
cd web && npm ci && npm run lint && npm run typecheck && npm test && npm run build
```

Workflows on pull requests from forks run only once the maintainer approves them. A
database change comes with an Alembic migration; a REST API change regenerates
`web/src/api/schema.d.ts` (`npm run gen:api`). Code, comments and docs are in English.

## License

[MIT](LICENSE)
