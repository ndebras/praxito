<p align="center">
  <img src="web/public/icon.svg" alt="" width="96" height="96">
</p>

<h1 align="center">Praxito ToDo List</h1>

<p align="center">
  <b>Your to-do list, on your own server, that Claude can run with you.</b><br>
  Type a task as you would say it, plan it on a calendar, get reminded on your phone,<br>
  or just ask Claude to do it.
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/python-3.12-blue.svg" alt="Python 3.12">
  <img src="https://img.shields.io/badge/react-19-blue.svg" alt="React 19">
</p>

---

Praxito is an open source to-do app for one person: projects, recurring tasks, reminders,
boards and a calendar, in the browser and on the phone. You host it yourself, so your tasks
stay in a database that you own. And as it speaks the
[Model Context Protocol](https://modelcontextprotocol.io), Claude can read and change your
tasks, with your consent: plan your day, sort your Inbox, turn an email into tasks.

![Quick add: a sentence becomes a task with its date, recurrence, priority, project and label](docs/images/quick-add.png)

## Five ways to use it

1. **Empty your head in seconds.** Press **Q** and type
   `Renew the passport on 15 March p2 #Home @admin`. The date, the priority, the project and
   the label are understood; you never fill in a form.
2. **Let Claude do the sorting.** Paste a long email in Claude and say "make tasks of this in
   my Work project". Or start the day with "plan my day": Claude proposes an order, you
   agree, and the tasks are rescheduled.
3. **Plan a week that fits.** See your appointments and your tasks on the same calendar, and
   drag what is left to do into the free hours.
4. **Stop remembering chores.** `Water the plants every! 10 days` comes back ten days after
   you really did it, and `Take the bins out every monday 20:00` sends a notification to
   your phone in time.
5. **Do it once, reuse it for ever.** Save the preparation of a trip as a template. For the
   next trip, choose a start date: every task gets its new date.

![The calendar of a week, with the tasks that are still to be planned at the side](docs/images/calendar.png)

[Try it on your computer](#try-it-locally) in a few minutes, or [host your own](#host-your-own).

## Features

**Capture fast**
- Quick add understands whole sentences, in English and French:
  `Pay the electricity bill every 1st of the month p2 #Home` gives a P2 task in project Home that
  repeats monthly. Dates, times, priorities, projects, sections, labels, deadlines and
  durations all fit in one line.
- Your labels are suggested as you type `@`.
- Paste several lines to create several tasks, or a web address to get a link with the
  title of its page.
- Share a page from an Android phone to Praxito, or add the one you read on a computer with a
  bookmark button: quick add opens with its title and its link.
- Descriptions and comments have a small text editor (bold, links, titles, lists,
  checkboxes) and are kept in Markdown. A small bar shows how many boxes of a task are ticked.

**Organize**
- Inbox, projects with an emoji and a description, sections, sub-tasks that fold, with a
  progress counter, colored labels, four priorities.
- Drag the projects of the sidebar into the order you want, and fold their sub-projects.
- Your favorite projects, filters and labels at the top of the menu.
- On the phone, swipe a task to complete it or to move it to another project; you choose what
  each side does.
- Recurring tasks with a rich grammar (`every other week`, `every last friday`,
  `tous les lundis`), from the due date or from completion (`every! 2 weeks`).
- Comments on tasks and projects, with attached files.
- Project templates: save a project, create it again from a start date, share it as a file.
- Drag a task, or all the selected ones, onto a project of the sidebar.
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

**Work without the network**
- Open Praxito in a plane or a cellar: your open tasks are there. Change them, comment, tick them
  off; all of it is sent once the network is back.
- What you add waits as you typed it, and "tomorrow" stays the day after you wrote it.
- A task changed in two places keeps both changes, and a message says what could not be kept.
- Lists update without reloading when Claude or another device changes something.

**Get reminded**
- Reminders by Web Push on desktop, Android and iPhone (installable PWA), or by email.
- An automatic reminder before every task with a time, 30 minutes by default, and more where
  you want them: `Call Ann tomorrow 15:00 !1h`.
- Postpone a reminder from its notification, from the task or by asking Claude.
- Vacation mode: no reminders, streaks kept, and the tasks missed rescheduled on return.

**Follow your progress**
- What was completed by day, week and project; progress and tasks at risk of each project.
- Karma: points, levels, daily and weekly goals, streaks.

**Work with Claude**
- A built-in MCP server with OAuth 2.1: add it to claude.ai as a custom connector and
  Claude can read, create, update and complete tasks, and attach files to them, with your
  consent per scope. The settings show who has access, and revoke it.
- Six [skills](docs/skills.md) that teach Claude to plan your day, review your week, sort the
  Inbox, capture tasks from a text and plan a project. In Claude Code:
  `/plugin install praxito --marketplace ndebras/praxito`. For claude.ai, upload the ZIP files of
  the [latest release](https://github.com/ndebras/praxito/releases/latest).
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
| `plugins/` | Claude skills for Praxito, installable as a Claude Code plugin |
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

No GitHub account is needed locally (`PRAXIS_ENVIRONMENT=local`, the default). Open
<http://localhost:5173>, then sign in from the browser's console:

```js
fetch("/auth/test-login", { method: "POST" }).then(() => location.reload())
```

## Host your own

Praxito runs on a small Linux server behind Apache (or any HTTPS reverse proxy). The full
procedure is in [docs/ci-cd.md](docs/ci-cd.md); in short, from your own fork:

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
| Offline: changes made without the network, conflicts | [docs/offline.md](docs/offline.md) |
| MCP server, OAuth, tools, connecting claude.ai | [docs/mcp.md](docs/mcp.md) |
| Claude skills: use, install, change | [docs/skills.md](docs/skills.md) |
| Backups to Google Drive, restore | [docs/backups.md](docs/backups.md) |
| Supervision: Uptime Kuma, external check | [docs/supervision.md](docs/supervision.md) |
| Rules for AI assistants working on the code | [CLAUDE.md](CLAUDE.md) |

## Versions

The current version is 1.7.0. Praxito is a personal project, in daily use, built for one user
per installation.

| Version | Content |
| --- | --- |
| 1.0 | Sign-in, data model, REST API, quick add, recurrences, web app and PWA, MCP server, backups |
| 1.1 | Sections, deadlines and durations, Upcoming, view options, filter language and search, activity log, API tokens, export, reminders and notifications, performance work |
| 1.2 | Boards, view bar, bulk actions, comments and attached files, short references, automatic reminders, email choice, supervision |
| 1.3 | Calendar, appointments of other agendas, iCal feeds, table view |
| 1.4 | Productivity, Karma, project insights, vacation mode |
| 1.5 | Text editor for descriptions and comments, titles of pasted links, project templates, label management, `praxito` command |
| 1.6 | Pages shared from a phone or a bookmarklet, swipe gestures, folded sub-tasks, favorites, emoji and description of projects, archived sections restored |
| 1.6.1 | Progress of the checkboxes of a task, connected apps to revoke, completed tasks by period and project, description of sections |
| 1.6.2 | Order of the projects by drag and drop, sub-projects folded in the sidebar |
| 1.6.3 | Claude skills, certificate of the mail server checked before reminder emails |
| 1.6.4 | Tasks dragged to a project of the sidebar, alone or as a selection, long press to select on a phone, connected apps told apart |
| 1.7.0 | Offline: open, read and change tasks without the network, quick add kept in Waiting, conflicts settled field by field; lists that update without reloading |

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

## What comes next

These are intentions, not promises: the order and the content may change with use.

- **Everyday comfort** (1.8): keyboard shortcuts on tasks, themes and accent colour,
  accessibility.

An idea, or a need that is missing here? Open an issue.

## License

[MIT](LICENSE)
